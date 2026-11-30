import type { ServerMessage } from "./protocol.js";
import {
  SessionHistoryStore,
  type SessionTimelineEntry,
} from "./session-history.js";

const DEFAULT_MAX_CACHED_ENTRIES = 500;
const DEFAULT_MAX_CACHED_BYTES = 2 * 1024 * 1024;

export interface SessionSubagentHistoryStoreOptions {
  maxCachedEntries?: number;
  maxCachedBytes?: number;
  loadRecentEntries?: (
    storageKey: string,
    maxEntries: number,
  ) => SessionTimelineEntry[];
  loadRecentEntriesBefore?: (
    storageKey: string,
    maxEntries: number,
    beforeTimestamp: string,
  ) => SessionTimelineEntry[];
  loadRecentEntriesAfter?: (
    storageKey: string,
    maxEntries: number,
    afterTimestamp: string,
  ) => SessionTimelineEntry[];
  onAppend?: (storageKey: string, entry: SessionTimelineEntry) => void;
  onDelete?: (storageKey: string) => void;
}

export class SessionSubagentHistoryStore {
  private readonly history: SessionHistoryStore;
  private readonly storageKeysBySession = new Map<string, Set<string>>();
  private readonly onDelete?: (storageKey: string) => void;

  constructor(options: SessionSubagentHistoryStoreOptions = {}) {
    this.onDelete = options.onDelete;
    this.history = new SessionHistoryStore(
      {
        maxCachedEntries:
          options.maxCachedEntries ?? DEFAULT_MAX_CACHED_ENTRIES,
        maxCachedBytes: options.maxCachedBytes ?? DEFAULT_MAX_CACHED_BYTES,
        loadRecentSessionHistoryEntries: options.loadRecentEntries,
        loadRecentSessionHistoryEntriesBefore: options.loadRecentEntriesBefore,
        loadRecentSessionHistoryEntriesAfter: options.loadRecentEntriesAfter,
      },
      options.onAppend,
    );
  }

  append(
    sessionId: string,
    threadId: string,
    message: ServerMessage,
  ): void {
    const storageKey = this.register(sessionId, threadId);
    this.history.append(storageKey, message);
  }

  listRecentEntries(
    sessionId: string,
    threadId: string,
    maxEntries: number,
  ): SessionTimelineEntry[] {
    return this.history.listRecentEntries(
      this.register(sessionId, threadId),
      maxEntries,
    );
  }

  listRecentEntriesBefore(
    sessionId: string,
    threadId: string,
    maxEntries: number,
    beforeTimestamp: string,
  ): SessionTimelineEntry[] {
    return this.history.listRecentEntriesBefore(
      this.register(sessionId, threadId),
      maxEntries,
      beforeTimestamp,
    );
  }

  listRecentEntriesAfter(
    sessionId: string,
    threadId: string,
    maxEntries: number,
    afterTimestamp: string,
  ): SessionTimelineEntry[] {
    return this.history.listRecentEntriesAfter(
      this.register(sessionId, threadId),
      maxEntries,
      afterTimestamp,
    );
  }

  deleteThread(sessionId: string, threadId: string): void {
    const storageKey = sessionSubagentHistoryStorageKey(sessionId, threadId);
    this.history.delete(storageKey);
    this.onDelete?.(storageKey);
    const storageKeys = this.storageKeysBySession.get(sessionId);
    storageKeys?.delete(storageKey);
    if (storageKeys?.size === 0) {
      this.storageKeysBySession.delete(sessionId);
    }
  }

  deleteSession(sessionId: string): void {
    const storageKeys = this.storageKeysBySession.get(sessionId);
    if (!storageKeys) {
      return;
    }
    for (const storageKey of storageKeys) {
      this.history.delete(storageKey);
      this.onDelete?.(storageKey);
    }
    this.storageKeysBySession.delete(sessionId);
  }

  private register(sessionId: string, threadId: string): string {
    const storageKey = sessionSubagentHistoryStorageKey(sessionId, threadId);
    const storageKeys = this.storageKeysBySession.get(sessionId) ?? new Set();
    storageKeys.add(storageKey);
    this.storageKeysBySession.set(sessionId, storageKeys);
    return storageKey;
  }
}

export function sessionSubagentHistoryStorageKey(
  sessionId: string,
  threadId: string,
): string {
  const normalizedSessionId = sessionId.trim();
  const normalizedThreadId = threadId.trim();
  if (!normalizedSessionId || !normalizedThreadId) {
    throw new Error("session_subagent_history_key_required");
  }
  return `subagent:${encodeURIComponent(normalizedSessionId)}:${encodeURIComponent(normalizedThreadId)}`;
}
