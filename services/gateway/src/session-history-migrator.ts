import fs from "node:fs";
import { appendFile, mkdir, open, rename, stat } from "node:fs/promises";
import path from "node:path";
import type { SegmentedEventHistoryStore } from "./segmented-event-history.js";
import type { SessionTimelineEntry } from "./session-history.js";

const DEFAULT_ACTIVE_HISTORY_MAX_BYTES = 20 * 1024 * 1024;
const TAIL_BOUNDARY_SCAN_BYTES = 64 * 1024;

export interface SessionHistoryMigratorOptions {
  activeHistoryMaxBytes?: number;
  onError?: (error: Error, context: string) => void;
}

export class SessionHistoryMigrator {
  private readonly eventsDirectoryPath: string;
  private readonly backupDirectoryPath: string;
  private readonly activeHistoryMaxBytes: number;
  private readonly onError: (error: Error, context: string) => void;
  private readonly sessionQueues = new Map<string, Promise<void>>();
  private readonly cancelledSessions = new Set<string>();
  private idle: Promise<void> = Promise.resolve();
  private started = false;

  constructor(
    private readonly dataDirectoryPath: string,
    private readonly segmentedStore: SegmentedEventHistoryStore,
    options: SessionHistoryMigratorOptions = {},
  ) {
    this.eventsDirectoryPath = path.join(this.dataDirectoryPath, "events");
    this.backupDirectoryPath = path.join(
      this.dataDirectoryPath,
      "events-backup",
    );
    this.activeHistoryMaxBytes = Math.max(
      1,
      Math.floor(
        options.activeHistoryMaxBytes ?? DEFAULT_ACTIVE_HISTORY_MAX_BYTES,
      ),
    );
    this.onError =
      options.onError ??
      ((error, context) => {
        console.error(`[event-history-migration] ${context}`, error);
      });
  }

  start(): void {
    if (this.started) {
      return;
    }
    this.started = true;
    for (const legacyFileName of this.listLegacyFiles()) {
      const sessionId = decodeLegacySessionId(legacyFileName);
      if (!sessionId) {
        continue;
      }
      this.idle = this.idle.then(() => this.enqueueMigration(sessionId));
    }
    this.idle = this.idle.catch((error: unknown) => {
      this.onError(asError(error), "旧会话历史迁移队列异常");
    });
  }

  append(sessionId: string, entry: SessionTimelineEntry): void {
    const legacyPath = this.legacyFilePath(sessionId);
    if (!fs.existsSync(legacyPath) && !this.sessionQueues.has(sessionId)) {
      this.segmentedStore.append(sessionId, entry);
      return;
    }

    this.enqueueSessionTask(sessionId, async () => {
      if (fs.existsSync(legacyPath)) {
        await appendFile(legacyPath, `${JSON.stringify(entry)}\n`, "utf8");
        return;
      }
      this.segmentedStore.append(sessionId, entry);
    });
  }

  cancel(sessionId: string): void {
    this.cancelledSessions.add(sessionId);
  }

  async flush(sessionId?: string): Promise<void> {
    if (sessionId) {
      await (this.sessionQueues.get(sessionId) ?? Promise.resolve());
      await this.segmentedStore.flush(sessionId);
      return;
    }
    await Promise.all(this.sessionQueues.values());
    await this.segmentedStore.flush();
  }

  async waitForIdle(): Promise<void> {
    await this.idle;
    await Promise.all(this.sessionQueues.values());
  }

  private async enqueueMigration(sessionId: string): Promise<void> {
    await this.enqueueSessionTask(sessionId, () => this.migrate(sessionId));
  }

  private enqueueSessionTask(
    sessionId: string,
    task: () => Promise<void>,
  ): Promise<void> {
    const previous = this.sessionQueues.get(sessionId) ?? Promise.resolve();
    const next = previous
      .catch(() => undefined)
      .then(task)
      .catch((error: unknown) => {
        this.onError(asError(error), `处理会话 ${sessionId} 历史失败`);
      });
    this.sessionQueues.set(sessionId, next);
    return next;
  }

  private async migrate(sessionId: string): Promise<void> {
    if (this.cancelledSessions.has(sessionId)) {
      return;
    }
    const legacyPath = this.legacyFilePath(sessionId);
    if (!fs.existsSync(legacyPath)) {
      return;
    }

    // 活动清单已存在说明上次迁移已完成关键写入，只需补做旧文件归档。
    if (!this.segmentedStore.hasActiveHistory(sessionId)) {
      const lines = await readCompleteTailLines(
        legacyPath,
        this.activeHistoryMaxBytes,
      );
      if (this.cancelledSessions.has(sessionId)) {
        return;
      }
      await this.segmentedStore.installImportedLines(sessionId, lines);
    }
    if (this.cancelledSessions.has(sessionId)) {
      return;
    }
    await this.archiveLegacyFile(sessionId, legacyPath);
  }

  private async archiveLegacyFile(
    sessionId: string,
    legacyPath: string,
  ): Promise<void> {
    const backupDirectoryPath = path.join(
      this.backupDirectoryPath,
      encodeURIComponent(sessionId),
    );
    await mkdir(backupDirectoryPath, { recursive: true });
    let targetPath = path.join(backupDirectoryPath, "legacy.jsonl");
    if (fs.existsSync(targetPath)) {
      const sourceStat = await stat(legacyPath);
      targetPath = path.join(
        backupDirectoryPath,
        `legacy-${Math.floor(sourceStat.mtimeMs)}.jsonl`,
      );
    }
    await rename(legacyPath, targetPath);
  }

  private listLegacyFiles(): string[] {
    try {
      return fs
        .readdirSync(this.eventsDirectoryPath, { withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name.endsWith(".jsonl"))
        .map((entry) => entry.name)
        .sort();
    } catch {
      return [];
    }
  }

  private legacyFilePath(sessionId: string): string {
    return path.join(
      this.eventsDirectoryPath,
      `${encodeURIComponent(sessionId)}.jsonl`,
    );
  }
}

async function readCompleteTailLines(
  filePath: string,
  maxBytes: number,
): Promise<string[]> {
  const fileStat = await stat(filePath);
  if (fileStat.size <= 0) {
    return [];
  }

  const file = await open(filePath, "r");
  try {
    let start = Math.max(0, fileStat.size - maxBytes);
    if (start > 0) {
      let cursor = start;
      let foundBoundary = false;
      while (cursor > 0 && !foundBoundary) {
        const chunkStart = Math.max(0, cursor - TAIL_BOUNDARY_SCAN_BYTES);
        const chunk = Buffer.allocUnsafe(cursor - chunkStart);
        const { bytesRead } = await file.read(
          chunk,
          0,
          chunk.length,
          chunkStart,
        );
        const newlineIndex = chunk.subarray(0, bytesRead).lastIndexOf(0x0a);
        if (newlineIndex >= 0) {
          start = chunkStart + newlineIndex + 1;
          foundBoundary = true;
        } else {
          cursor = chunkStart;
          start = chunkStart;
        }
      }
    }

    const bytesToRead = fileStat.size - start;
    const content = Buffer.allocUnsafe(bytesToRead);
    let offset = 0;
    while (offset < bytesToRead) {
      const { bytesRead } = await file.read(
        content,
        offset,
        bytesToRead - offset,
        start + offset,
      );
      if (bytesRead <= 0) {
        break;
      }
      offset += bytesRead;
    }
    return content
      .subarray(0, offset)
      .toString("utf8")
      .split("\n")
      .filter((line) => line.trim().length > 0);
  } finally {
    await file.close();
  }
}

function decodeLegacySessionId(fileName: string): string | undefined {
  const encoded = fileName.slice(0, -".jsonl".length);
  try {
    return decodeURIComponent(encoded);
  } catch {
    return undefined;
  }
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
