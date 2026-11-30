import { buildSessionTokenUsageSnapshot, type SessionTokenUsageSnapshot, type SessionTokenUsageStore } from "./session-token-usage.js";
import type { SessionTimelineEntry } from "./session-history.js";

interface RecoveryOptions {
  store: SessionTokenUsageStore;
  load: (sessionId: string) => Promise<SessionTimelineEntry[]>;
  onRecovered: () => void;
  isSessionPresent?: (sessionId: string) => boolean;
  now?: () => number;
  emptyTtlMs?: number;
  maxEmptySessions?: number;
}

export class SessionTokenUsageRecoveryBusyError extends Error {
  constructor() { super("session_token_usage_recovery_busy"); }
}

/** 仅由受 HttpReadBudget 限制的历史接口调用；同会话共享读盘，不增加后台任务。 */
export class SessionTokenUsageRecovery {
  private readonly pending = new Map<string, Promise<SessionTokenUsageSnapshot | undefined>>();
  private readonly emptyUntil = new Map<string, number>();

  constructor(private readonly options: RecoveryOptions) {}

  async get(sessionId: string): Promise<SessionTokenUsageSnapshot | undefined> {
    const current = this.options.store.getSession(sessionId);
    if (current) { this.emptyUntil.delete(sessionId); return current; }
    const pending = this.pending.get(sessionId);
    if (pending) return pending;
    const now = this.options.now ?? Date.now;
    if ((this.emptyUntil.get(sessionId) ?? -Infinity) > now()) return undefined;
    this.emptyUntil.delete(sessionId);
    // HTTP 提前断开会释放响应预算，但读盘尚未结束；独立上限避免此时叠加扫描。
    if (this.pending.size >= 4) throw new SessionTokenUsageRecoveryBusyError();
    const work = this.recover(sessionId);
    this.pending.set(sessionId, work);
    try { return await work; }
    finally { this.pending.delete(sessionId); }
  }

  private async recover(sessionId: string): Promise<SessionTokenUsageSnapshot | undefined> {
    const entries = await this.options.load(sessionId);
    if (this.options.isSessionPresent?.(sessionId) === false) return undefined;
    // 读取期间实时事件可能已写入更新快照，不能被旧磁盘内容覆盖。
    const current = this.options.store.getSession(sessionId);
    if (current) return current;
    const recovered = buildSessionTokenUsageSnapshot(entries);
    if (recovered) {
      this.options.store.upsertSession(sessionId, recovered);
      this.options.onRecovered();
      return recovered;
    }
    const max = Math.max(1, this.options.maxEmptySessions ?? 128);
    while (this.emptyUntil.size >= max) this.emptyUntil.delete(this.emptyUntil.keys().next().value!);
    // 旧会话可能根本没有用量事件；短期负缓存防止每次翻页都重扫两轮。
    this.emptyUntil.set(sessionId, (this.options.now ?? Date.now)() + (this.options.emptyTtlMs ?? 5_000));
    return undefined;
  }
}
