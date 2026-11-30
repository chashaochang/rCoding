import type { RemoteSession } from "./session.js";

export class SessionStore {
  private readonly sessions = new Map<string, RemoteSession>();

  constructor(
    seedSessions: RemoteSession[],
    private readonly onChange?: (sessions: RemoteSession[]) => void,
  ) {
    for (const session of seedSessions) {
      this.sessions.set(session.id, session);
    }
  }

  listSessions(): RemoteSession[] {
    return Array.from(this.sessions.values());
  }

  getSessionById(sessionId: string): RemoteSession | undefined {
    return this.sessions.get(sessionId);
  }

  saveSession(session: RemoteSession): RemoteSession {
    this.sessions.set(session.id, session);
    this.notifyChange();
    return session;
  }

  updateSession(sessionId: string, updater: (existingSession: RemoteSession) => RemoteSession): RemoteSession | undefined {
    const existingSession = this.sessions.get(sessionId);

    if (!existingSession) {
      return undefined;
    }

    const nextSession = updater(existingSession);
    this.sessions.set(sessionId, nextSession);
    this.notifyChange();
    return nextSession;
  }

  /**
   * 对一批会话执行内存更新，并把最终快照一次性交给持久化层。
   * 返回 undefined 表示当前会话无需修改，可避免启动迁移产生无效写入。
   */
  updateSessions(
    updater: (existingSession: RemoteSession) => RemoteSession | undefined,
  ): RemoteSession[] {
    const updatedSessions: RemoteSession[] = [];
    for (const [sessionId, existingSession] of this.sessions) {
      const nextSession = updater(existingSession);
      if (!nextSession || nextSession === existingSession) {
        continue;
      }
      this.sessions.set(sessionId, nextSession);
      updatedSessions.push(nextSession);
    }
    if (updatedSessions.length > 0) {
      this.notifyChange();
    }
    return updatedSessions;
  }

  deleteSession(sessionId: string): boolean {
    const deleted = this.sessions.delete(sessionId);
    if (deleted) {
      this.notifyChange();
    }
    return deleted;
  }

  private notifyChange(): void {
    this.onChange?.(this.listSessions());
  }
}
