export type SessionBusyReason = "active_session" | "turn_lock";

export class SessionBusyError extends Error {
  constructor(
    sessionId: string,
    reason: SessionBusyReason = "active_session",
  ) {
    super("当前会话已有任务在执行，请等待本轮完成后再继续追问");
    this.name = "SessionBusyError";
    this.sessionId = sessionId;
    this.reason = reason;
  }

  readonly sessionId: string;
  readonly reason: SessionBusyReason;
}

export class SessionTurnLock {
  private readonly lockedSessionIds = new Set<string>();

  tryAcquire(sessionId: string): (() => void) | undefined {
    if (this.lockedSessionIds.has(sessionId)) {
      return undefined;
    }

    this.lockedSessionIds.add(sessionId);
    let released = false;
    return () => {
      if (released) {
        return;
      }

      released = true;
      this.lockedSessionIds.delete(sessionId);
    };
  }

  isLocked(sessionId: string): boolean {
    return this.lockedSessionIds.has(sessionId);
  }

  listLockedSessionIds(): string[] {
    return [...this.lockedSessionIds];
  }
}
