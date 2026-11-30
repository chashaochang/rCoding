import fsPromises from "node:fs/promises";
import path from "node:path";
import { readDirectContentPage } from "./agent-content-page.js";
import type { AgentRuntimeEvent, TimelineItem } from "./agent-runtime-event.js";
import type { SessionContentPagePayload } from "./protocol.js";
import {
  AGENT_CONTENT_STORE_VERSION,
  agentContentObjectDataPath,
  agentContentSessionDirectory,
  applyPersistedContentState,
  asError,
  calculateContentStats,
  compactPersistedContentObject,
  contentCompactionThreshold,
  hashStorageKey,
  loadContentSession,
  persistedContentSnapshot,
  positiveInteger,
  resolveAgentContentObjectPath,
  writeBufferAtomic,
  writeContentIndexAtomic,
  type ContentIndexSnapshot,
  type ContentObjectState,
  type ContentSessionState,
  type NormalizedContentStoreOptions,
} from "./agent-content-persistence.js";
import {
  AGENT_CONTENT_TEXT_FIELDS,
  appendContentPreviewTail,
  attachContentReference,
  cloneValue,
  contentOmittedRange,
  ensurePreviewParts,
  isCompletedTimelineItem,
  mutationStringAtPath,
  previewParts,
  readStringPath,
  referenceFromContentObject,
  refreshContentReferences,
  renderContentPreview,
  retainUtf8Buffer,
  safeUtf8Page,
  setStringPath,
} from "./agent-content-value.js";

export { resolveAgentContentObjectPath } from "./agent-content-persistence.js";

const DEFAULT_INLINE_BYTES = 64 * 1024;
const DEFAULT_PAGE_BYTES = 256 * 1024;
const DEFAULT_OBJECT_MAX_BYTES = 16 * 1024 * 1024;
const DEFAULT_OBJECT_HEAD_BYTES = 8 * 1024 * 1024;
const DEFAULT_SESSION_MAX_BYTES = 64 * 1024 * 1024;
const DEFAULT_SESSION_MAX_OBJECTS = 256;
const DEFAULT_COMPRESSED_OBJECT_BYTES = 64 * 1024;
const DEFAULT_INDEX_FLUSH_MS = 250;

export interface AgentContentStoreOptions {
  inlineBytes?: number;
  pageBytes?: number;
  objectMaxBytes?: number;
  objectHeadBytes?: number;
  sessionMaxBytes?: number;
  sessionMaxObjects?: number;
  compressedObjectBytes?: number;
  indexFlushMs?: number;
  onError?: AgentContentStoreErrorListener;
}

export type AgentContentStoreErrorListener = (
  sessionId: string,
  error: Error,
) => void;

export type AgentContentPage = SessionContentPagePayload;

export interface AgentContentStats {
  objectCount: number;
  fullObjectCount: number;
  compressedObjectCount: number;
  retainedBytes: number;
}

/**
 * assistant、thinking 和工具详情共用的大内容对象存储。
 * 引用和磁盘路径都由哈希生成；高频追加按 session 串行写入，索引有界合并后原子替换。
 */
export class AgentContentStore {
  private readonly options: NormalizedContentStoreOptions;
  private readonly sessions = new Map<string, ContentSessionState>();
  private readonly queues = new Map<string, Promise<void>>();
  private readonly indexTimers = new Map<string, NodeJS.Timeout>();
  private readonly errorListeners = new Set<AgentContentStoreErrorListener>();
  private pendingBytes = 0;
  private pendingOperations = 0;
  private activeReads = 0;
  private readonly writeFailures = new Map<string, Error>();
  private readonly objectCacheSizes = new WeakMap<ContentObjectState, number>();
  private readonly sessionCacheSizes = new Map<string, number>();

  constructor(
    private readonly rootPath: string,
    options: AgentContentStoreOptions = {},
  ) {
    const objectMaxBytes = positiveInteger(
      options.objectMaxBytes,
      DEFAULT_OBJECT_MAX_BYTES,
    );
    this.options = {
      inlineBytes: positiveInteger(options.inlineBytes, DEFAULT_INLINE_BYTES),
      pageBytes: positiveInteger(options.pageBytes, DEFAULT_PAGE_BYTES),
      objectMaxBytes,
      objectHeadBytes: Math.min(
        objectMaxBytes,
        positiveInteger(options.objectHeadBytes, DEFAULT_OBJECT_HEAD_BYTES),
      ),
      sessionMaxBytes: positiveInteger(
        options.sessionMaxBytes,
        DEFAULT_SESSION_MAX_BYTES,
      ),
      sessionMaxObjects: positiveInteger(
        options.sessionMaxObjects,
        DEFAULT_SESSION_MAX_OBJECTS,
      ),
      compressedObjectBytes: Math.min(
        objectMaxBytes,
        positiveInteger(
          options.compressedObjectBytes,
          DEFAULT_COMPRESSED_OBJECT_BYTES,
        ),
      ),
      indexFlushMs: positiveInteger(
        options.indexFlushMs,
        DEFAULT_INDEX_FLUSH_MS,
      ),
    };
    if (options.onError) {
      this.errorListeners.add(options.onError);
    }
  }

  onError(listener: AgentContentStoreErrorListener): () => void {
    this.errorListeners.add(listener);
    return () => this.errorListeners.delete(listener);
  }

  capture(event: AgentRuntimeEvent, item: TimelineItem, externalFields: readonly string[] = []): TimelineItem {
    if (event.type !== "timeline" || event.sessionId !== item.sessionId) {
      return cloneValue(item);
    }
    // 同步事件源不能等待背压；在分配额外副本前拒绝异常大的一次输入。
    const incomingBytes = Buffer.byteLength(JSON.stringify(item), "utf8");
    if (incomingBytes > 16 * 1024 * 1024 || this.pendingOperations >= 1000
      || this.pendingBytes + incomingBytes * 2 + 64 * 1024 > 32 * 1024 * 1024) {
      throw new Error("agent_content_capacity_exceeded");
    }
    if (this.writeFailures.has(item.sessionId)) this.retrySession(item.sessionId);
    const next = cloneValue(item) as TimelineItem & Record<string, unknown>;
    const session = this.sessionState(item.sessionId);
    let createdObject = false;

    for (const field of AGENT_CONTENT_TEXT_FIELDS) {
      const currentValue = readStringPath(next, field);
      if (currentValue === undefined) {
        continue;
      }
      const existingReference = next.contentRefs?.[field];
      const replacement = mutationStringAtPath(event, field);
      if (!existingReference) {
        if (!externalFields.includes(field) && Buffer.byteLength(currentValue, "utf8") <= this.options.inlineBytes) {
          continue;
        }
        const object = this.createObject(session, item, field, currentValue);
        createdObject = true;
        setStringPath(next, field, renderContentPreview(object, this.options.inlineBytes));
        attachContentReference(next, field, referenceFromContentObject(object));
        continue;
      }

      const object = session.objects.get(existingReference.contentRef);
      if (!object) {
        const recreated = this.createObject(session, item, field, currentValue);
        createdObject = true;
        setStringPath(next, field, renderContentPreview(recreated, this.options.inlineBytes));
        attachContentReference(next, field, referenceFromContentObject(recreated));
        continue;
      }

      if (
        event.mutation.operation === "append"
        && event.mutation.field === field
      ) {
        this.appendObject(session, object, event.mutation.delta, currentValue);
      } else if (replacement !== undefined) {
        this.replaceObject(session, object, replacement);
      }
      object.logicalCompleted = isCompletedTimelineItem(item);
      setStringPath(next, field, renderContentPreview(object, this.options.inlineBytes));
      attachContentReference(next, field, referenceFromContentObject(object));
    }

    if (createdObject || isCompletedTimelineItem(item)) this.enforceSessionLimits(session);
    refreshContentReferences(next, session);
    if (session.dirtyIndex) {
      this.scheduleIndexFlush(session.sessionId, createdObject || isCompletedTimelineItem(item) ? 0 : this.options.indexFlushMs);
    }
    this.enforceCacheBudget(session.sessionId);
    return next;
  }

  async read(
    sessionId: string,
    contentRef: string,
    offset = 0,
    maxBytes = this.options.pageBytes,
  ): Promise<AgentContentPage> {
    await this.flush(sessionId);
    const session = this.sessionState(sessionId);
    const object = session.objects.get(contentRef);
    if (!object) {
      throw new Error("agent_content_not_found");
    }
    const requestedPageBytes = Number.isFinite(maxBytes)
      ? Math.max(1, Math.trunc(maxBytes))
      : this.options.pageBytes;
    const pageLimit = Math.min(this.options.pageBytes, requestedPageBytes);
    if (this.activeReads >= 4) throw new Error("agent_content_read_busy");
    this.activeReads++;
    let direct: Awaited<ReturnType<typeof readDirectContentPage>>;
    try {
      direct = await readDirectContentPage(agentContentObjectDataPath(this.rootPath, session, object),
        Number.isFinite(offset) ? offset : 0, pageLimit, object.logicalRetentionLimit);
    } finally { this.activeReads--; }
    if (direct) {
      return {
        contentRef, text: direct.buffer.toString("utf8"), startByte: direct.start, endByte: direct.end,
        ...(direct.end < direct.retainedBytes ? { nextOffset: direct.end } : {}),
        totalBytes: object.logicalTotalBytes, retainedBytes: direct.retainedBytes,
        omittedBytes: Math.max(0, object.logicalTotalBytes - direct.retainedBytes),
        ...contentOmittedRange(object, direct.retainedBytes),
      };
    }
    const retained = await this.readRetainedBuffer(session, object);
    const requestedOffset = Math.min(retained.length, Number.isFinite(offset) ? Math.max(0, Math.trunc(offset)) : 0);
    const slice = safeUtf8Page(retained, requestedOffset, pageLimit);
    return {
      contentRef,
      text: slice.buffer.toString("utf8"),
      startByte: slice.start,
      endByte: slice.end,
      ...(slice.end < retained.length ? { nextOffset: slice.end } : {}),
      totalBytes: object.logicalTotalBytes,
      retainedBytes: retained.length,
      omittedBytes: Math.max(0, object.logicalTotalBytes - retained.length),
      ...contentOmittedRange(object, retained.length),
    };
  }

  async readAllRetained(
    sessionId: string,
    contentRef: string,
  ): Promise<AgentContentPage> {
    await this.flush(sessionId);
    const session = this.sessionState(sessionId);
    const object = session.objects.get(contentRef);
    if (!object) {
      throw new Error("agent_content_not_found");
    }
    const retained = await this.readRetainedBuffer(session, object);
    return {
      contentRef,
      text: retained.toString("utf8"),
      startByte: 0,
      endByte: retained.length,
      totalBytes: object.logicalTotalBytes,
      retainedBytes: retained.length,
      omittedBytes: Math.max(0, object.logicalTotalBytes - retained.length),
      ...contentOmittedRange(object, retained.length),
    };
  }

  stats(sessionId: string): AgentContentStats {
    const session = this.sessionState(sessionId);
    const objects = [...session.objects.values()];
    return {
      objectCount: objects.length,
      fullObjectCount: objects.filter((object) => !object.logicalCompressed).length,
      compressedObjectCount: objects.filter((object) => object.logicalCompressed).length,
      retainedBytes: objects.reduce(
        (sum, object) => sum + object.logicalRetainedBytes,
        0,
      ),
    };
  }

  async flush(sessionId?: string): Promise<void> {
    if (sessionId) {
      await this.flushSession(sessionId);
      return;
    }
    await Promise.all([...this.sessions.keys()].map((id) => this.flushSession(id)));
  }

  async delete(sessionId: string): Promise<void> {
    this.clearIndexTimer(sessionId);
    const task = this.enqueue(sessionId, async () => {
      await fsPromises.rm(agentContentSessionDirectory(this.rootPath, sessionId), {
        recursive: true,
        force: true,
      });
    });
    await task;
    this.sessions.delete(sessionId);
    this.sessionCacheSizes.delete(sessionId);
  }

  async close(): Promise<void> {
    for (const sessionId of [...this.indexTimers.keys()]) {
      this.clearIndexTimer(sessionId);
    }
    await this.flush();
    this.sessions.clear();
    this.sessionCacheSizes.clear();
  }

  resourceStats() {
    return { pendingBytes: this.pendingBytes, pendingOperations: this.pendingOperations,
      cachedSessions: this.sessions.size, activeReads: this.activeReads };
  }

  private createObject(
    session: ContentSessionState,
    item: TimelineItem,
    field: string,
    value: string,
  ): ContentObjectState {
    if (session.objects.size >= 4096) throw new Error("agent_content_object_capacity_exceeded");
    const objectKey = hashStorageKey("object", `${item.itemId}\0${field}`);
    const contentRef = `agent-content:v1:${session.sessionKey}:${objectKey}`;
    const full = Buffer.from(value, "utf8");
    const retained = retainUtf8Buffer(
      full,
      this.options.objectMaxBytes,
      this.options.objectHeadBytes,
    );
    const completed = isCompletedTimelineItem(item);
    const ordinal = session.nextOrdinal;
    session.nextOrdinal += 1;
    const object: ContentObjectState = {
      contentRef,
      objectKey,
      itemKey: hashStorageKey("item", item.itemId),
      field,
      totalBytes: 0,
      retainedBytes: 0,
      omittedBytes: 0,
      physicalBytes: 0,
      retentionLimit: this.options.objectMaxBytes,
      headBytes: retained.headBytes,
      completed: false,
      compressed: false,
      ordinal,
      logicalTotalBytes: full.length,
      logicalRetainedBytes: retained.buffer.length,
      logicalOmittedBytes: Math.max(0, full.length - retained.buffer.length),
      logicalPhysicalBytes: retained.buffer.length,
      logicalRetentionLimit: this.options.objectMaxBytes,
      logicalHeadBytes: retained.headBytes,
      logicalCompleted: completed,
      logicalCompressed: false,
      ...previewParts(value, this.options.inlineBytes),
    };
    session.objects.set(contentRef, object);
    session.revision += 1;
    session.dirtyIndex = true;

    this.enqueue(session.sessionId, async () => {
      const dataPath = agentContentObjectDataPath(this.rootPath, session, object);
      await writeBufferAtomic(dataPath, retained.buffer);
      applyPersistedContentState(object, {
        totalBytes: full.length,
        retainedBytes: retained.buffer.length,
        omittedBytes: Math.max(0, full.length - retained.buffer.length),
        physicalBytes: retained.buffer.length,
        retentionLimit: this.options.objectMaxBytes,
        headBytes: retained.headBytes,
        completed,
        compressed: false,
      });
    }, full.length + retained.buffer.length);
    this.accountObject(session.sessionId, object);
    return object;
  }

  private appendObject(
    session: ContentSessionState,
    object: ContentObjectState,
    delta: string,
    projectedValue: string,
  ): void {
    if (delta.length === 0) {
      return;
    }
    ensurePreviewParts(object, projectedValue.slice(0, -delta.length), this.options.inlineBytes);
    appendContentPreviewTail(object, delta, this.options.inlineBytes);
    this.accountObject(session.sessionId, object);
    const payload = Buffer.from(delta, "utf8");
    object.logicalTotalBytes += payload.length;
    object.logicalPhysicalBytes += payload.length;
    object.logicalRetainedBytes = Math.min(
      object.logicalTotalBytes,
      object.logicalRetentionLimit,
    );
    object.logicalOmittedBytes = Math.max(
      0,
      object.logicalTotalBytes - object.logicalRetainedBytes,
    );
    session.revision += 1;
    session.dirtyIndex = true;

    this.enqueue(session.sessionId, async () => {
      const dataPath = agentContentObjectDataPath(this.rootPath, session, object);
      await fsPromises.mkdir(path.dirname(dataPath), { recursive: true });
      await fsPromises.appendFile(dataPath, payload);
      object.totalBytes += payload.length;
      object.physicalBytes += payload.length;
      object.completed = object.logicalCompleted;
      if (object.physicalBytes > contentCompactionThreshold(object)) {
        await compactPersistedContentObject(dataPath, object, retainUtf8Buffer);
      } else {
        object.retainedBytes = Math.min(object.totalBytes, object.retentionLimit);
        object.omittedBytes = Math.max(0, object.totalBytes - object.retainedBytes);
      }
    }, payload.length);
  }

  private replaceObject(
    session: ContentSessionState,
    object: ContentObjectState,
    value: string,
  ): void {
    const payload = Buffer.from(value, "utf8");
    const retained = retainUtf8Buffer(
      payload,
      object.logicalRetentionLimit,
      Math.min(object.logicalHeadBytes, object.logicalRetentionLimit),
    );
    object.logicalTotalBytes = payload.length;
    object.logicalRetainedBytes = retained.buffer.length;
    object.logicalOmittedBytes = Math.max(0, payload.length - retained.buffer.length);
    object.logicalPhysicalBytes = retained.buffer.length;
    object.logicalHeadBytes = retained.headBytes;
    Object.assign(object, previewParts(value, this.options.inlineBytes));
    this.accountObject(session.sessionId, object);
    session.revision += 1;
    session.dirtyIndex = true;

    this.enqueue(session.sessionId, async () => {
      const dataPath = agentContentObjectDataPath(this.rootPath, session, object);
      await writeBufferAtomic(dataPath, retained.buffer);
      applyPersistedContentState(object, {
        totalBytes: payload.length,
        retainedBytes: retained.buffer.length,
        omittedBytes: Math.max(0, payload.length - retained.buffer.length),
        physicalBytes: retained.buffer.length,
        retentionLimit: object.logicalRetentionLimit,
        headBytes: retained.headBytes,
        completed: object.logicalCompleted,
        compressed: object.logicalCompressed,
      });
    }, payload.length + retained.buffer.length);
  }

  private enforceSessionLimits(session: ContentSessionState): void {
    const candidates = [...session.objects.values()]
      .filter((object) => object.logicalCompleted && !object.logicalCompressed)
      .sort((left, right) => left.ordinal - right.ordinal);
    let stats = calculateContentStats(session);
    while (
      candidates.length > 0
      && (
        stats.retainedBytes > this.options.sessionMaxBytes
        || stats.fullObjectCount > this.options.sessionMaxObjects
      )
    ) {
      const object = candidates.shift() as ContentObjectState;
      const compressedLimit = Math.min(
        this.options.compressedObjectBytes,
        object.logicalRetentionLimit,
      );
      object.logicalRetentionLimit = compressedLimit;
      object.logicalHeadBytes = Math.floor(compressedLimit / 2);
      object.logicalRetainedBytes = Math.min(
        object.logicalTotalBytes,
        compressedLimit,
      );
      object.logicalOmittedBytes = Math.max(
        0,
        object.logicalTotalBytes - object.logicalRetainedBytes,
      );
      object.logicalCompressed = true;
      session.revision += 1;
      session.dirtyIndex = true;
      this.enqueue(session.sessionId, async () => {
        object.retentionLimit = compressedLimit;
        object.headBytes = Math.floor(compressedLimit / 2);
        object.compressed = true;
        const dataPath = agentContentObjectDataPath(this.rootPath, session, object);
        await compactPersistedContentObject(dataPath, object, retainUtf8Buffer);
      });
      stats = calculateContentStats(session);
    }
  }

  private async readRetainedBuffer(
    session: ContentSessionState,
    object: ContentObjectState,
  ): Promise<Buffer> {
    if (this.activeReads >= 4) throw new Error("agent_content_read_busy");
    this.activeReads++;
    try {
      const file = agentContentObjectDataPath(this.rootPath, session, object);
      const stat = await fsPromises.stat(file);
      if (stat.size > 32 * 1024 * 1024) throw new Error("agent_content_read_capacity_exceeded");
      const data = await fsPromises.readFile(file);
      return retainUtf8Buffer(data, object.logicalRetentionLimit, object.logicalHeadBytes).buffer;
    } finally { this.activeReads--; }
  }

  private sessionState(sessionId: string): ContentSessionState {
    const existing = this.sessions.get(sessionId);
    if (existing) {
      this.sessions.delete(sessionId);
      this.sessions.set(sessionId, existing);
      return existing;
    }
    this.enforceCacheBudget(sessionId, true);
    const loaded = loadContentSession(
      this.rootPath,
      sessionId,
      this.options,
      (error) => this.reportError(sessionId, error),
    );
    this.sessions.set(sessionId, loaded);
    for (const object of loaded.objects.values()) this.accountObject(sessionId, object);
    this.enforceCacheBudget(sessionId);
    return loaded;
  }

  private scheduleIndexFlush(sessionId: string, delay = this.options.indexFlushMs): void {
    if (this.indexTimers.has(sessionId)) {
      return;
    }
    const timer = setTimeout(() => {
      this.indexTimers.delete(sessionId);
      const session = this.sessions.get(sessionId);
      if (session) {
        this.enqueue(sessionId, () => this.writeIndex(session));
      }
    }, delay);
    timer.unref?.();
    this.indexTimers.set(sessionId, timer);
  }

  private clearIndexTimer(sessionId: string): void {
    const timer = this.indexTimers.get(sessionId);
    if (timer) {
      clearTimeout(timer);
      this.indexTimers.delete(sessionId);
    }
  }

  private async flushSession(sessionId: string): Promise<void> {
    this.clearIndexTimer(sessionId);
    const session = this.sessions.get(sessionId);
    if (session?.dirtyIndex) {
      this.enqueue(sessionId, () => this.writeIndex(session));
    }
    await (this.queues.get(sessionId) ?? Promise.resolve());
    const failure = this.writeFailures.get(sessionId);
    if (failure) throw failure;
  }

  private async writeIndex(session: ContentSessionState): Promise<void> {
    if (!session.dirtyIndex) {
      return;
    }
    const revision = session.revision;
    const snapshot: ContentIndexSnapshot = {
      version: AGENT_CONTENT_STORE_VERSION,
      sessionKey: session.sessionKey,
      nextOrdinal: session.nextOrdinal,
      objects: [...session.objects.values()]
        .filter((object) => object.totalBytes > 0 || object.logicalTotalBytes === 0)
        .sort((left, right) => left.ordinal - right.ordinal)
        .map(persistedContentSnapshot),
    };
    const directoryPath = agentContentSessionDirectory(this.rootPath, session.sessionId);
    await fsPromises.mkdir(directoryPath, { recursive: true });
    await writeContentIndexAtomic(path.join(directoryPath, "index.json"), snapshot);
    // 同步 capture 会先更新逻辑状态，较早入队的索引任务可能先于后续正文写入。
    // 只有正文元数据全部追平逻辑状态才能清除 dirty，否则后续 flush 必须补写索引。
    const fullyPersisted = [...session.objects.values()].every(object =>
      object.totalBytes === object.logicalTotalBytes && object.retainedBytes === object.logicalRetainedBytes
      && object.omittedBytes === object.logicalOmittedBytes && object.physicalBytes === object.logicalPhysicalBytes
      && object.retentionLimit === object.logicalRetentionLimit && object.headBytes === object.logicalHeadBytes
      && object.completed === object.logicalCompleted && object.compressed === object.logicalCompressed);
    if (session.revision === revision && fullyPersisted) {
      session.dirtyIndex = false;
      // 正文已在磁盘，完成对象不继续持有头尾预览，后续读取由页/正文引用恢复。
      for (const object of session.objects.values()) {
        if (object.logicalCompleted) {
          delete object.previewHead;
          delete object.previewTail;
          this.accountObject(session.sessionId, object);
        }
      }
    }
  }

  private enqueue(sessionId: string, operation: () => Promise<void>, bytes = 1024): Promise<void> {
    if (this.pendingOperations >= 1024 || this.pendingBytes + bytes > 32 * 1024 * 1024) {
      throw new Error("agent_content_write_capacity_exceeded");
    }
    this.pendingOperations++;
    this.pendingBytes += bytes;
    const previous = this.queues.get(sessionId) ?? Promise.resolve();
    const task = previous.then(operation).finally(() => {
      this.pendingOperations--;
      this.pendingBytes -= bytes;
    });
    this.queues.set(sessionId, task);
    void task.then(
      () => {
        if (this.queues.get(sessionId) === task) {
          this.queues.delete(sessionId);
        }
      },
      (error: unknown) => {
        if (!this.writeFailures.has(sessionId)) this.reportError(sessionId, asError(error));
        this.writeFailures.set(sessionId, asError(error));
        if (this.queues.get(sessionId) === task) {
          this.queues.delete(sessionId);
        }
      },
    );
    return task;
  }

  private enforceCacheBudget(currentId: string, adding = false): void {
    // 元数据和预览也计入预算；无需依赖会话是否仍被侧栏订阅。
    let bytes = 0;
    for (const size of this.sessionCacheSizes.values()) bytes += size;
    for (const [id, session] of this.sessions) {
      if (bytes <= 32 * 1024 * 1024 && this.sessions.size + Number(adding) <= 8) break;
      if (id === currentId || this.queues.has(id) || session.dirtyIndex) continue;
      bytes -= this.sessionCacheSizes.get(id) ?? 0;
      this.sessions.delete(id);
      this.sessionCacheSizes.delete(id);
      this.writeFailures.delete(id);
    }
    if (bytes > 32 * 1024 * 1024 || this.sessions.size + Number(adding) > 8) throw new Error("agent_content_cache_capacity_exceeded");
  }

  private accountObject(sessionId: string, object: ContentObjectState): void {
    const size = 768 + ((object.previewHead?.length ?? 0) + (object.previewTail?.length ?? 0)) * 2;
    const previous = this.objectCacheSizes.get(object) ?? 0;
    this.sessionCacheSizes.set(sessionId, (this.sessionCacheSizes.get(sessionId) ?? 0) + size - previous);
    this.objectCacheSizes.set(object, size);
  }

  /** 用户重试新一轮时重新从已落盘内容恢复，不能继续使用失败写入的逻辑元数据。 */
  retrySession(sessionId: string): void {
    if (!this.writeFailures.has(sessionId) || this.queues.has(sessionId)) return;
    this.sessions.delete(sessionId);
    this.sessionCacheSizes.delete(sessionId);
    this.writeFailures.delete(sessionId);
  }

  markFailed(sessionId: string, error: Error): void {
    if (this.sessions.has(sessionId)) this.writeFailures.set(sessionId, error);
  }

  private reportError(sessionId: string, error: Error): void {
    for (const listener of this.errorListeners) {
      try {
        listener(sessionId, error);
      } catch {
        // 诊断回调不能阻断现有会话输出。
      }
    }
  }
}
