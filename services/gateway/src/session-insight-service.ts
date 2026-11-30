import type { GatewayPersistence } from "./persistence.js";
import {
  SessionChangeIndexStore,
  type SessionChangeListPage,
  type SessionChangeListQuery,
  type SessionChangeSummary,
  type SessionTurnFileChanges,
} from "./session-change-index.js";
import {
  SessionCockpitStore,
  type SessionCockpitSnapshot,
} from "./session-cockpit.js";
import type { RemoteSession } from "./session.js";
import type { SessionTimelineEntry } from "./session-history.js";
import {
  buildSessionDiffChunkFromIndex,
  buildSessionDiffLineIndex,
  type SessionDiffLineIndex,
  type SessionFileDiffChunk,
} from "./session-changes.js";

const RECOVERY_MAX_ENTRIES = 5_000;
const PERSIST_DEBOUNCE_MS = 250;
const MAX_DIFF_INDEX_ENTRIES = 4;
const MAX_DIFF_INDEX_CACHE_BYTES = 32 * 1024 * 1024;
const MAX_SINGLE_DIFF_INDEX_BYTES = 16 * 1024 * 1024;

interface CachedDiffIndex {
  contentRef?: string;
  source: string;
  index: SessionDiffLineIndex;
  bytes: number;
}

interface SessionInsightServiceDependencies {
  persistence: Pick<GatewayPersistence,
    | "loadSessionCockpit"
    | "saveSessionCockpit"
    | "loadSessionChangeIndex"
    | "saveSessionChangeIndex"
    | "loadSessionDiff"
    | "saveSessionDiff"
    | "flushSessionInsights"
    | "deleteSessionInsights"
  >;
  getSession: (sessionId: string) => RemoteSession | undefined;
  loadRecentEntries: (
    sessionId: string,
    maxEntries: number,
  ) => SessionTimelineEntry[];
  hasEarlierHistory: (sessionId: string) => boolean;
  readDiffContent?: (sessionId: string, contentRef: string) => Promise<{ text: string; totalBytes: number; omittedBytes: number }>;
}

export class SessionInsightService {
  private readonly cockpitStore = new SessionCockpitStore();
  private readonly changeStore = new SessionChangeIndexStore();
  private readonly initialized = new Set<string>();
  private readonly recovered = new Set<string>();
  private readonly recoveryTasks = new Map<string, Promise<void>>();
  private readonly dirtySessionIds = new Set<string>();
  private readonly diffIndexes = new Map<string, CachedDiffIndex>();
  private diffIndexBytes = 0;
  private persistTimer?: NodeJS.Timeout;

  constructor(private readonly dependencies: SessionInsightServiceDependencies) {}

  record(sessionId: string, entry: SessionTimelineEntry): void {
    const session = this.dependencies.getSession(sessionId);
    if (!session) {
      return;
    }
    this.initialize(session);
    const cockpitChanged = this.cockpitStore.record(session, entry);
    const changeUpdates = this.changeStore.record(sessionId, entry);
    if (changeUpdates.length > 0) {
      for (const update of changeUpdates) {
        if (update.diff || update.replaceDiff) {
          this.deleteDiffIndexes(sessionId, update.path);
          this.dependencies.persistence.saveSessionDiff(
            sessionId,
            update.path,
            update.diff,
          );
        }
      }
    }
    if (cockpitChanged || changeUpdates.length > 0
      || (entry.message.type === "session-output"
        && ["turn/started", "turn/completed"].includes(entry.message.payload.eventType || ""))) {
      this.queuePersist(sessionId);
    }
  }

  async getOverview(session: RemoteSession): Promise<SessionCockpitSnapshot> {
    await this.ensureRecovered(session);
    return structuredClone(this.cockpitStore.syncSession(session));
  }

  async getChangesSummary(
    session: RemoteSession,
    previewLimit = 5,
  ): Promise<SessionChangeSummary> {
    await this.ensureRecovered(session);
    return this.changeStore.getSummary(session.id, previewLimit);
  }

  async getTurnFileCounts(
    session: RemoteSession,
    turnIds: Iterable<string>,
  ): Promise<Record<string, number>> {
    await this.ensureRecovered(session);
    return this.changeStore.turnFileCounts(session.id, turnIds);
  }

  async getTurnFileChanges(
    session: RemoteSession,
    turnIds: Iterable<string>,
  ): Promise<Record<string, SessionTurnFileChanges>> {
    await this.ensureRecovered(session);
    return this.changeStore.turnFileChanges(session.id, turnIds);
  }

  async listChanges(
    session: RemoteSession,
    query: SessionChangeListQuery,
  ): Promise<SessionChangeListPage> {
    await this.ensureRecovered(session);
    return this.changeStore.list(session.id, query);
  }

  async getDiff(session: RemoteSession, filePath: string): Promise<string | undefined> {
    await this.ensureRecovered(session);
    const source = this.changeStore.getDiffSource(session.id, filePath);
    if (source.contentRef && this.dependencies.readDiffContent) {
      const content = await this.dependencies.readDiffContent(session.id, source.contentRef);
      if (content.omittedBytes > 0 || content.totalBytes > 4 * 1024 * 1024) {
        throw new Error('历史补丁不完整，请在会话中查看已保留内容');
      }
      return content.text;
    }
    if (source.truncated) throw new Error('历史补丁仅保留预览，请在会话中查看');
    const cached = this.changeStore.getDiff(session.id, filePath);
    if (cached !== undefined) {
      return cached;
    }
    const persisted = this.dependencies.persistence.loadSessionDiff(
      session.id,
      filePath,
    );
    if (persisted !== undefined) {
      this.changeStore.setDiff(session.id, filePath, persisted);
    }
    return persisted;
  }

  async getDiffChunk(
    session: RemoteSession,
    filePath: string,
    cursor: number,
    limit: number,
    ignoreWhitespace = false,
  ): Promise<SessionFileDiffChunk | undefined> {
    await this.ensureRecovered(session);
    const source = this.changeStore.getDiffSource(session.id, filePath);
    const cacheKey = `${session.id}\u0000${filePath}\u0000${ignoreWhitespace ? "1" : "0"}`;
    let cached = this.diffIndexes.get(cacheKey);
    const diff = source.contentRef && cached?.contentRef === source.contentRef
      ? cached.source : await this.getDiff(session, filePath);
    if (!diff) return undefined;
    if (!cached || cached.source !== diff || cached.contentRef !== source.contentRef) {
      if (cached) this.removeDiffIndex(cacheKey, cached);
      const index = buildSessionDiffLineIndex(diff, ignoreWhitespace);
      const bytes = Buffer.byteLength(index.content, "utf8")
        + index.lineOffsets.byteLength
        + index.oldLineStarts.byteLength
        + index.newLineStarts.byteLength;
      cached = { source: diff, index, bytes, contentRef: source.contentRef };
      if (bytes <= MAX_SINGLE_DIFF_INDEX_BYTES) {
        this.diffIndexes.set(cacheKey, cached);
        this.diffIndexBytes += bytes;
        this.trimDiffIndexes();
      }
    } else {
      // Map 的插入顺序同时作为轻量 LRU；命中后移到末尾。
      this.diffIndexes.delete(cacheKey);
      this.diffIndexes.set(cacheKey, cached);
    }
    return buildSessionDiffChunkFromIndex(cached.index, filePath, cursor, limit);
  }

  async flush(sessionId?: string): Promise<void> {
    if (!sessionId && this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = undefined;
    }
    if (sessionId) {
      this.persistSession(sessionId);
      this.dirtySessionIds.delete(sessionId);
    } else {
      this.persistDirtySessions();
    }
    await this.dependencies.persistence.flushSessionInsights(sessionId);
  }

  async delete(sessionId: string): Promise<void> {
    this.dirtySessionIds.delete(sessionId);
    this.initialized.delete(sessionId);
    this.recovered.delete(sessionId);
    this.recoveryTasks.delete(sessionId);
    this.cockpitStore.delete(sessionId);
    this.changeStore.delete(sessionId);
    this.deleteDiffIndexes(sessionId);
    await this.dependencies.persistence.deleteSessionInsights(sessionId);
  }

  private initialize(session: RemoteSession): void {
    if (this.initialized.has(session.id)) {
      return;
    }
    const cockpit = this.dependencies.persistence.loadSessionCockpit(session.id);
    const changes = this.dependencies.persistence.loadSessionChangeIndex(session.id);
    if (cockpit) {
      this.cockpitStore.seed(cockpit);
    } else {
      const initial = this.cockpitStore.syncSession(session);
      initial.completeness = "partial";
    }
    if (changes) {
      this.changeStore.seed(changes);
    } else {
      this.changeStore.markCompleteness(session.id, "partial");
    }
    if (cockpit && changes) {
      this.recovered.add(session.id);
    }
    this.initialized.add(session.id);
  }

  private async ensureRecovered(session: RemoteSession): Promise<void> {
    this.initialize(session);
    if (this.recovered.has(session.id)) {
      return;
    }
    const existing = this.recoveryTasks.get(session.id);
    if (existing) {
      await existing;
      return;
    }
    const task = this.recover(session);
    this.recoveryTasks.set(session.id, task);
    try {
      await task;
    } finally {
      if (this.recoveryTasks.get(session.id) === task) {
        this.recoveryTasks.delete(session.id);
      }
    }
  }

  private async recover(session: RemoteSession): Promise<void> {
    // 先让出请求调用栈，避免打开详情时把其他同步 UI 数据全部堵在恢复前。
    await new Promise<void>((resolve) => setImmediate(resolve));
    const entries = this.dependencies.loadRecentEntries(
      session.id,
      RECOVERY_MAX_ENTRIES,
    );
    const cockpit = new SessionCockpitStore();
    const changes = new SessionChangeIndexStore();
    for (const entry of entries) {
      cockpit.record(session, entry);
      changes.record(session.id, entry);
    }
    const bounded = entries.length >= RECOVERY_MAX_ENTRIES
      || this.dependencies.hasEarlierHistory(session.id);
    const completeness = bounded ? "bounded-recovery" : "complete";
    const cockpitSnapshot = cockpit.syncSession(session);
    cockpitSnapshot.completeness = completeness;
    changes.markCompleteness(session.id, completeness);
    this.cockpitStore.seed(cockpitSnapshot);
    const changeSnapshot = changes.snapshot(session.id);
    if (changeSnapshot) {
      this.changeStore.seed(changeSnapshot);
      for (const file of Object.values(changeSnapshot.files)) {
        const diff = changes.getDiff(session.id, file.path);
        if (diff) {
          this.changeStore.setDiff(session.id, file.path, diff);
          this.dependencies.persistence.saveSessionDiff(session.id, file.path, diff);
        }
      }
    }
    this.recovered.add(session.id);
    this.queuePersist(session.id);
  }

  private queuePersist(sessionId: string): void {
    this.dirtySessionIds.add(sessionId);
    if (this.persistTimer) {
      return;
    }
    this.persistTimer = setTimeout(() => {
      this.persistTimer = undefined;
      this.persistDirtySessions();
    }, PERSIST_DEBOUNCE_MS);
    this.persistTimer.unref?.();
  }

  private persistDirtySessions(): void {
    const sessionIds = [...this.dirtySessionIds];
    this.dirtySessionIds.clear();
    for (const sessionId of sessionIds) {
      this.persistSession(sessionId);
    }
  }

  private persistSession(sessionId: string): void {
    const cockpit = this.cockpitStore.snapshot(sessionId);
    if (cockpit) {
      this.dependencies.persistence.saveSessionCockpit(sessionId, cockpit);
    }
    const changes = this.changeStore.snapshot(sessionId);
    if (changes) {
      this.dependencies.persistence.saveSessionChangeIndex(sessionId, changes);
    }
  }

  private removeDiffIndex(cacheKey: string, cached: CachedDiffIndex): void {
    if (this.diffIndexes.delete(cacheKey)) {
      this.diffIndexBytes = Math.max(0, this.diffIndexBytes - cached.bytes);
    }
  }

  private deleteDiffIndexes(sessionId: string, filePath?: string): void {
    const prefix = `${sessionId}\u0000${filePath ? `${filePath}\u0000` : ""}`;
    for (const [cacheKey, cached] of this.diffIndexes) {
      if (cacheKey.startsWith(prefix)) this.removeDiffIndex(cacheKey, cached);
    }
  }

  private trimDiffIndexes(): void {
    while (
      this.diffIndexes.size > MAX_DIFF_INDEX_ENTRIES
      || this.diffIndexBytes > MAX_DIFF_INDEX_CACHE_BYTES
    ) {
      const oldest = this.diffIndexes.entries().next().value as [string, CachedDiffIndex] | undefined;
      if (!oldest) break;
      this.removeDiffIndex(oldest[0], oldest[1]);
    }
  }
}
