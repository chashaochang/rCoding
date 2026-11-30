import type { TimelineItem } from "./agent-runtime-event.js";

export interface AgentTimelineUpdate {
  sessionId: string;
  sequence: number;
  item: TimelineItem;
}

export interface TimelineStreamScheduler {
  now(): number;
  setTimeout(callback: () => void, delayMs: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface AgentTimelineStreamOptions {
  windowMs?: number;
  scheduler?: TimelineStreamScheduler;
}

interface SessionStreamState {
  lastEmittedAt?: number;
  pending: Map<string, AgentTimelineUpdate>;
  timer?: unknown;
  pendingBytes: number;
  sizes: Map<string, number>;
}

const DEFAULT_WINDOW_MS = 60;

/** 每个 session 独立执行 leading + trailing 合并，内存只与窗口内活动条目数相关。 */
export class AgentTimelineStreamCoalescer {
  private readonly sessions = new Map<string, SessionStreamState>();
  private readonly windowMs: number;
  private readonly scheduler: TimelineStreamScheduler;

  constructor(
    private readonly emit: (updates: AgentTimelineUpdate[]) => void,
    options: AgentTimelineStreamOptions = {},
  ) {
    this.windowMs = Math.max(1, Math.trunc(options.windowMs ?? DEFAULT_WINDOW_MS));
    this.scheduler = options.scheduler ?? defaultScheduler;
  }

  push(update: AgentTimelineUpdate): void {
    const state = this.sessionState(update.sessionId);
    const now = this.scheduler.now();
    if (
      state.lastEmittedAt === undefined
      || (state.pending.size === 0 && now - state.lastEmittedAt >= this.windowMs)
    ) {
      this.emit([cloneUpdate(update)]);
      state.lastEmittedAt = now;
      return;
    }

    const bytes = Buffer.byteLength(JSON.stringify(update), "utf8") * 2;
    state.pendingBytes += bytes - (state.sizes.get(update.item.itemId) ?? 0);
    state.sizes.set(update.item.itemId, bytes);
    state.pending.set(update.item.itemId, cloneUpdate(update));
    if (state.pending.size >= 64 || state.pendingBytes >= 1024 * 1024) {
      this.flush(update.sessionId);
      return;
    }
    if (isTerminal(update.item)) {
      this.flush(update.sessionId);
      return;
    }
    if (state.timer !== undefined) {
      return;
    }
    const elapsed = now - state.lastEmittedAt;
    state.timer = this.scheduler.setTimeout(
      () => this.flush(update.sessionId),
      Math.max(0, this.windowMs - elapsed),
    );
  }

  flush(sessionId?: string): void {
    if (sessionId) {
      this.flushSession(sessionId);
      return;
    }
    for (const id of [...this.sessions.keys()]) {
      this.flushSession(id);
    }
  }

  dispose(): void {
    for (const state of this.sessions.values()) {
      if (state.timer !== undefined) {
        this.scheduler.clearTimeout(state.timer);
      }
    }
    this.sessions.clear();
  }

  delete(sessionId: string): void {
    this.flushSession(sessionId);
    this.sessions.delete(sessionId);
  }

  private flushSession(sessionId: string): void {
    const state = this.sessions.get(sessionId);
    if (!state) {
      return;
    }
    if (state.timer !== undefined) {
      this.scheduler.clearTimeout(state.timer);
      state.timer = undefined;
    }
    if (state.pending.size === 0) {
      return;
    }
    const updates = [...state.pending.values()]
      .sort((left, right) => left.sequence - right.sequence)
      .map(cloneUpdate);
    state.pending.clear();
    state.pendingBytes = 0;
    state.sizes.clear();
    state.lastEmittedAt = this.scheduler.now();
    this.emit(updates);
  }

  private sessionState(sessionId: string): SessionStreamState {
    const existing = this.sessions.get(sessionId);
    if (existing) {
      return existing;
    }
    const state: SessionStreamState = { pending: new Map(), pendingBytes: 0, sizes: new Map() };
    this.sessions.set(sessionId, state);
    return state;
  }
}

const defaultScheduler: TimelineStreamScheduler = {
  now: () => Date.now(),
  setTimeout: (callback, delayMs) => setTimeout(callback, delayMs),
  clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout),
};

function isTerminal(item: TimelineItem): boolean {
  if (item.kind === "assistant-message" || item.kind === "reasoning") {
    return item.status !== "streaming";
  }
  if (item.kind === "tool-call") {
    return item.status !== "running";
  }
  return true;
}

function cloneUpdate(update: AgentTimelineUpdate): AgentTimelineUpdate {
  return structuredClone(update);
}
