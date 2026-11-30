import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import fsPromises from "node:fs/promises";
import path from "node:path";

export const AGENT_CONTENT_STORE_VERSION = 1;

export interface PersistedContentObject {
  contentRef: string;
  objectKey: string;
  itemKey: string;
  field: string;
  totalBytes: number;
  retainedBytes: number;
  omittedBytes: number;
  physicalBytes: number;
  retentionLimit: number;
  headBytes: number;
  completed: boolean;
  compressed: boolean;
  ordinal: number;
}

export interface ContentIndexSnapshot {
  version: typeof AGENT_CONTENT_STORE_VERSION;
  sessionKey: string;
  nextOrdinal: number;
  objects: PersistedContentObject[];
}

export interface ContentObjectState extends PersistedContentObject {
  logicalTotalBytes: number;
  logicalRetainedBytes: number;
  logicalOmittedBytes: number;
  logicalPhysicalBytes: number;
  logicalRetentionLimit: number;
  logicalHeadBytes: number;
  logicalCompleted: boolean;
  logicalCompressed: boolean;
  previewHead?: string;
  previewTail?: string;
}

export interface ContentSessionState {
  sessionId: string;
  sessionKey: string;
  nextOrdinal: number;
  objects: Map<string, ContentObjectState>;
  revision: number;
  dirtyIndex: boolean;
}

export interface NormalizedContentStoreOptions {
  inlineBytes: number;
  pageBytes: number;
  objectMaxBytes: number;
  objectHeadBytes: number;
  sessionMaxBytes: number;
  sessionMaxObjects: number;
  compressedObjectBytes: number;
  indexFlushMs: number;
}

export function resolveAgentContentObjectPath(
  rootPath: string,
  sessionId: string,
  itemId: string,
  field: string,
): string {
  return path.join(
    agentContentSessionDirectory(rootPath, sessionId),
    `${hashStorageKey("object", `${itemId}\0${field}`)}.bin`,
  );
}

export function agentContentSessionDirectory(
  rootPath: string,
  sessionId: string,
): string {
  return path.resolve(rootPath, hashStorageKey("session", sessionId));
}

export function agentContentObjectDataPath(
  rootPath: string,
  session: ContentSessionState,
  object: ContentObjectState,
): string {
  return path.join(
    agentContentSessionDirectory(rootPath, session.sessionId),
    `${object.objectKey}.bin`,
  );
}

export function loadContentSession(
  rootPath: string,
  sessionId: string,
  options: NormalizedContentStoreOptions,
  onError: (error: Error) => void,
): ContentSessionState {
  const sessionKey = hashStorageKey("session", sessionId);
  const state: ContentSessionState = {
    sessionId,
    sessionKey,
    nextOrdinal: 1,
    objects: new Map(),
    revision: 0,
    dirtyIndex: false,
  };
  const directoryPath = agentContentSessionDirectory(rootPath, sessionId);
  const indexPath = path.join(directoryPath, "index.json");
  if (!fs.existsSync(indexPath)) {
    return state;
  }
  try {
    if (fs.statSync(indexPath).size > 8 * 1024 * 1024) throw new Error("agent_content_index_capacity_exceeded");
    const parsed = JSON.parse(fs.readFileSync(indexPath, "utf8")) as unknown;
    if (!isIndexSnapshot(parsed) || parsed.sessionKey !== sessionKey) {
      throw new Error("agent_content_index_invalid");
    }
    if (parsed.objects.length > 4096) throw new Error("agent_content_object_capacity_exceeded");
    state.nextOrdinal = Math.max(1, parsed.nextOrdinal);
    for (const persisted of parsed.objects) {
      const object: ContentObjectState = {
        ...persisted,
        logicalTotalBytes: persisted.totalBytes,
        logicalRetainedBytes: persisted.retainedBytes,
        logicalOmittedBytes: persisted.omittedBytes,
        logicalPhysicalBytes: persisted.physicalBytes,
        logicalRetentionLimit: persisted.retentionLimit || options.objectMaxBytes,
        logicalHeadBytes: persisted.headBytes,
        logicalCompleted: persisted.completed,
        logicalCompressed: persisted.compressed,
      };
      const dataPath = path.join(directoryPath, `${object.objectKey}.bin`);
      if (!fs.existsSync(dataPath)) {
        continue;
      }
      const actualBytes = fs.statSync(dataPath).size;
      if (actualBytes > object.physicalBytes) {
        const recoveredBytes = actualBytes - object.physicalBytes;
        object.totalBytes += recoveredBytes;
        object.logicalTotalBytes += recoveredBytes;
        state.dirtyIndex = true;
      }
      object.physicalBytes = actualBytes;
      object.logicalPhysicalBytes = actualBytes;
      object.retainedBytes = Math.min(object.totalBytes, object.retentionLimit);
      object.omittedBytes = Math.max(0, object.totalBytes - object.retainedBytes);
      object.logicalRetainedBytes = object.retainedBytes;
      object.logicalOmittedBytes = object.omittedBytes;
      state.objects.set(object.contentRef, object);
      state.nextOrdinal = Math.max(state.nextOrdinal, object.ordinal + 1);
    }
  } catch (error) {
    onError(asError(error));
    // 不得把超限/损坏索引当成空会话，后续保存会覆盖原历史。
    throw error;
  }
  return state;
}

export function persistedContentSnapshot(
  object: ContentObjectState,
): PersistedContentObject {
  return {
    contentRef: object.contentRef,
    objectKey: object.objectKey,
    itemKey: object.itemKey,
    field: object.field,
    totalBytes: object.totalBytes,
    retainedBytes: object.retainedBytes,
    omittedBytes: object.omittedBytes,
    physicalBytes: object.physicalBytes,
    retentionLimit: object.retentionLimit,
    headBytes: object.headBytes,
    completed: object.completed,
    compressed: object.compressed,
    ordinal: object.ordinal,
  };
}

export function applyPersistedContentState(
  object: ContentObjectState,
  value: Pick<
    PersistedContentObject,
    | "totalBytes"
    | "retainedBytes"
    | "omittedBytes"
    | "physicalBytes"
    | "retentionLimit"
    | "headBytes"
    | "completed"
    | "compressed"
  >,
): void {
  Object.assign(object, value);
}

export function calculateContentStats(session: ContentSessionState): {
  objectCount: number;
  fullObjectCount: number;
  compressedObjectCount: number;
  retainedBytes: number;
} {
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

export function contentCompactionThreshold(object: ContentObjectState): number {
  const tailBytes = Math.max(1, object.retentionLimit - object.headBytes);
  return object.retentionLimit + tailBytes;
}

export async function compactPersistedContentObject(
  dataPath: string,
  object: ContentObjectState,
  retain: (
    value: Buffer,
    maxBytes: number,
    headBytes: number,
  ) => { buffer: Buffer; headBytes: number },
): Promise<void> {
  const current = await fsPromises.readFile(dataPath);
  const retained = retain(current, object.retentionLimit, object.headBytes);
  await writeBufferAtomic(dataPath, retained.buffer);
  object.physicalBytes = retained.buffer.length;
  object.retainedBytes = retained.buffer.length;
  object.headBytes = retained.headBytes;
  object.omittedBytes = Math.max(0, object.totalBytes - retained.buffer.length);
}

export async function writeBufferAtomic(
  filePath: string,
  value: Buffer,
): Promise<void> {
  const temporaryPath = `${filePath}.${process.pid}-${randomUUID()}.tmp`;
  await fsPromises.mkdir(path.dirname(filePath), { recursive: true });
  try {
    await fsPromises.writeFile(temporaryPath, value);
    await fsPromises.rename(temporaryPath, filePath);
  } finally {
    await fsPromises.rm(temporaryPath, { force: true }).catch(() => undefined);
  }
}

export async function writeContentIndexAtomic(
  filePath: string,
  value: unknown,
): Promise<void> {
  await writeBufferAtomic(filePath, Buffer.from(JSON.stringify(value), "utf8"));
}

export function hashStorageKey(prefix: string, value: string): string {
  return `${prefix}-${createHash("sha256").update(value).digest("hex")}`;
}

export function positiveInteger(
  value: number | undefined,
  fallback: number,
): number {
  return Number.isFinite(value) && (value as number) > 0
    ? Math.max(1, Math.trunc(value as number))
    : fallback;
}

export function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

function isIndexSnapshot(value: unknown): value is ContentIndexSnapshot {
  return isRecord(value)
    && value.version === AGENT_CONTENT_STORE_VERSION
    && typeof value.sessionKey === "string"
    && typeof value.nextOrdinal === "number"
    && Number.isInteger(value.nextOrdinal)
    && Array.isArray(value.objects)
    && value.objects.every(isPersistedContentObject);
}

function isPersistedContentObject(value: unknown): value is PersistedContentObject {
  return isRecord(value)
    && typeof value.contentRef === "string"
    && typeof value.objectKey === "string"
    && typeof value.itemKey === "string"
    && typeof value.field === "string"
    && nonNegativeInteger(value.totalBytes)
    && nonNegativeInteger(value.retainedBytes)
    && nonNegativeInteger(value.omittedBytes)
    && nonNegativeInteger(value.physicalBytes)
    && nonNegativeInteger(value.retentionLimit)
    && nonNegativeInteger(value.headBytes)
    && typeof value.completed === "boolean"
    && typeof value.compressed === "boolean"
    && nonNegativeInteger(value.ordinal);
}

function nonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
