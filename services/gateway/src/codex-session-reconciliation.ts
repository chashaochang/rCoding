import { setImmediate } from "node:timers/promises";
import type { CodexAppServerClient, CodexRequestOptions } from "./codex-app-server-client.js";
import type { ServerMessage } from "./protocol.js";
import type { RemoteSession } from "./session.js";
import type { SessionHistoryStore } from "./session-history.js";
import { recoverCodexBranchTurn } from "./session-branch-recovery.js";

export interface ReconciliationTarget {
  sessionId: string;
  providerConfigId?: string;
  threadId: string;
  turnId: string;
  lastTurnStartedAt?: string;
  previousCompletedTurnId?: string;
}

export const isActiveReconciliationStatus = (status: string) =>
  status === "running" || status === "starting" || status === "waiting-approval";

export function reconciliationTarget(session: RemoteSession): ReconciliationTarget | undefined {
  if (session.runtime === "assistant-api") return undefined;
  if ((session.provider ?? "codex") !== "codex") return undefined;
  const turnId = isActiveReconciliationStatus(session.status) ? session.activeTurnId
    : session.pendingReconciliationTurnId === session.lastCompletedTurnId ? session.pendingReconciliationTurnId : undefined;
  if (!turnId) return undefined;
  return { sessionId: session.id, providerConfigId: session.providerConfigId,
    threadId: session.providerSessionId || session.id, turnId,
    lastTurnStartedAt: session.lastTurnStartedAt,
    previousCompletedTurnId: session.lastCompletedTurnId === turnId ? undefined : session.lastCompletedTurnId };
}

/** idle 可能先于真实完成通知到达；只允许修复原来的轮次，绝不覆盖新的准备/执行。 */
export function matchesReconciliationTarget(session: RemoteSession | undefined, target: ReconciliationTarget): boolean {
  if (!session || session.runtime === "assistant-api" || (session.provider ?? "codex") !== "codex"
    || session.id !== target.sessionId || session.providerConfigId !== target.providerConfigId
    || (session.providerSessionId || session.id) !== target.threadId
    || session.lastTurnStartedAt !== target.lastTurnStartedAt) return false;
  return session.activeTurnId
    ? session.activeTurnId === target.turnId && isActiveReconciliationStatus(session.status)
    : ["completed", "failed", "cancelled"].includes(session.status) && session.lastCompletedTurnId === target.turnId;
}

export interface ReconciliationResult {
  kind: "active" | "recovered" | "obsolete" | "busy";
  recoveredItems: number;
  scannedEntries: number;
  scannedBytes: number;
  nativeRequests: number;
  elapsedMs: number;
}

export interface CodexReconciliationHost {
  client: Pick<CodexAppServerClient, "request" | "onNotification">;
  history: SessionHistoryStore;
  getSession: (sessionId: string) => RemoteSession | undefined;
  tryAcquire: (sessionId: string) => (() => void) | undefined;
  applyEvent: (event: ServerMessage, skipOutput: boolean) => void;
  restoreActive: (target: ReconciliationTarget) => void;
  recordReplayed: (event: ServerMessage) => void;
}

interface NativeTurn { id: string; status: string; completedAt?: number | null }
interface RecoveryLimits { maxHistoryEntries?: number; maxHistoryBytes?: number; timeoutMs?: number }

/** 只读核验后提交缺失事件。历史不完整、网络未知或落盘失败均不得伪造终态。 */
export async function reconcileCodexSession(
  host: CodexReconciliationHost, target: ReconciliationTarget, signal: AbortSignal,
  limits: RecoveryLimits = {},
): Promise<ReconciliationResult> {
  const startedAt = Date.now();
  const deadline = startedAt + (limits.timeoutMs ?? 60_000);
  let scannedEntries = 0; let scannedBytes = 0; let nativeRequests = 0; let nativeBytes = 0;
  const result = (kind: ReconciliationResult["kind"], recoveredItems = 0): ReconciliationResult =>
    ({ kind, recoveredItems, scannedEntries, scannedBytes, nativeRequests, elapsedMs: Date.now() - startedAt });
  const checkBudget = () => {
    signal.throwIfAborted();
    if (Date.now() >= deadline) throw new Error("session_reconciliation_limit");
  };
  const isCurrent = () => matchesReconciliationTarget(host.getSession(target.sessionId), target);
  const wait = <T>(work: Promise<T>, timeoutMs = deadline - Date.now()): Promise<T> => {
    try { checkBudget(); }
    catch (error) { void work.catch(() => undefined); return Promise.reject(error); }
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => finish(new Error("session_reconciliation_limit")), Math.max(1, timeoutMs));
      const aborted = () => finish(signal.reason);
      const finish = (error?: unknown, value?: T) => {
        clearTimeout(timer); signal.removeEventListener("abort", aborted);
        if (error !== undefined) reject(error); else resolve(value as T);
      };
      signal.addEventListener("abort", aborted, { once: true });
      work.then((value) => finish(undefined, value), (error) => finish(error));
    });
  };
  checkBudget();
  if (!isCurrent()) return result("obsolete");
  const reader = {
    request: async <T>(method: string, params: Record<string, unknown>, options?: CodexRequestOptions): Promise<T> => {
      checkBudget();
      nativeRequests++;
      const timeoutMs = Math.min(10_000, deadline - Date.now(), options?.timeoutMs ?? 10_000);
      const value = await wait(host.client.request<T>(method, params, { ...options, signal, timeoutMs }), timeoutMs);
      checkBudget();
      nativeBytes += Buffer.byteLength(JSON.stringify(value));
      if (nativeBytes > 32 * 1024 * 1024) throw new Error("session_reconciliation_limit");
      return value;
    },
  };
  const readLatest = async () => {
    const response = await reader.request<{ data?: NativeTurn[] }>("thread/turns/list", {
      threadId: target.threadId, limit: 1, sortDirection: "desc", itemsView: "notLoaded",
    });
    const turn = response.data?.[0];
    if (!turn || typeof turn.id !== "string") throw new Error("session_reconciliation_unavailable");
    return turn;
  };
  const liveItems = new Set<string>();
  let liveTerminal = false;
  const unsubscribe = host.client.onNotification((message) => {
    const params = message.params;
    if (params?.threadId !== target.threadId) return;
    const turn = params.turn as { id?: string } | undefined;
    if ((params.turnId ?? turn?.id) !== target.turnId) return;
    const item = params.item as { id?: string } | undefined;
    if (message.method === "item/completed" && typeof item?.id === "string" && liveItems.size <= 5_000) liveItems.add(item.id);
    if (message.method === "turn/completed") liveTerminal = true;
  });
  try {
    const latest = await readLatest();
    if (!isCurrent() || latest.id !== target.turnId) return result("obsolete");
    if (latest.status === "inProgress") {
      const release = host.tryAcquire(target.sessionId);
      if (!release) return result("busy");
      try { if (isCurrent()) host.restoreActive(target); }
      finally { release(); }
      return result("active");
    }
    if (!["completed", "failed", "interrupted"].includes(latest.status)) throw new Error("session_reconciliation_unavailable");

    const completedItems = new Set<string>();
    let hasTerminal = false;
    const iterator = host.history.streamEntries(target.sessionId);
    try { while (true) {
      const next = await wait(iterator.next());
      if (next.done) break;
      const entry = next.value;
      checkBudget();
      scannedEntries++;
      scannedBytes += Buffer.byteLength(JSON.stringify(entry));
      if (scannedEntries > (limits.maxHistoryEntries ?? 200_000)
        || scannedBytes > (limits.maxHistoryBytes ?? 256 * 1024 * 1024)) throw new Error("session_reconciliation_limit");
      const event = entry.message;
      if (event.type === "session-output") {
        const json = event.payload.jsonPayload as { turnId?: string; turn?: { id?: string }; item?: { id?: string } } | undefined;
        if ((json?.turnId ?? json?.turn?.id) === target.turnId) {
          if (event.payload.eventType === "item/completed" && typeof json?.item?.id === "string") completedItems.add(json.item.id);
          if (event.payload.eventType === "turn/completed") hasTerminal = true;
        }
      }
      if (scannedEntries % 100 === 0) await setImmediate();
    } } finally { void iterator.return(undefined).catch(() => undefined); }
    if (!isCurrent()) return result("obsolete");
    const events = await recoverCodexBranchTurn(reader, target.threadId, target.sessionId, target.turnId,
      completedItems, { timeoutMs: deadline - Date.now(), allowEmptyTurn: true });
    const confirmed = await readLatest();
    // 原生自动续跑也会改变最近轮次，不能只依赖 Gateway 是否已收到新轮通知。
    if (!isCurrent() || confirmed.id !== target.turnId || confirmed.status !== latest.status) return result("obsolete");
    checkBudget();
    if (liveItems.size > 5_000) throw new Error("session_reconciliation_limit");
    const release = host.tryAcquire(target.sessionId);
    if (!release) return result("busy");
    try {
      if (!isCurrent()) return result("obsolete");
      let recoveredItems = 0;
      const terminal = events.at(-1)!;
      for (const event of events.slice(0, -1)) {
        const itemId = (event.payload as { jsonPayload?: { item?: { id?: string } } }).jsonPayload?.item?.id;
        if (!itemId || liveItems.has(itemId)) continue;
        host.recordReplayed(event);
        host.applyEvent(event, false);
        recoveredItems++;
        if (recoveredItems % 100 === 0) {
          await setImmediate();
          checkBudget();
          if (!isCurrent()) return result("obsolete", recoveredItems);
        }
      }
      // 先完成输出持久化；磁盘故障不能留下“已完成但回复尚未保存”的假成功。
      await wait(host.history.flush(target.sessionId));
      checkBudget();
      if (!isCurrent()) return result("obsolete", recoveredItems);
      const skipOutput = hasTerminal || liveTerminal;
      if (!skipOutput) host.recordReplayed(terminal);
      host.applyEvent(terminal, skipOutput);
      await wait(host.history.flush(target.sessionId));
      return result("recovered", recoveredItems);
    } finally { release(); }
  } finally { unsubscribe?.(); }
}
