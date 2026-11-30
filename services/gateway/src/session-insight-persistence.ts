import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import fsPromises from "node:fs/promises";
import path from "node:path";
import { CoalescedJsonWriter } from "./coalesced-json-writer.js";
import type { SessionChangeIndexSnapshot } from "./session-change-index.js";
import type { SessionCockpitSnapshot } from "./session-cockpit.js";

interface SessionInsightWriteState {
  cockpitWriter: CoalescedJsonWriter<SessionCockpitSnapshot>;
  changesWriter: CoalescedJsonWriter<SessionChangeIndexSnapshot>;
  pendingDiffs: Map<string, string>;
  diffFlush?: Promise<void>;
  accepting: boolean;
}

function safeFileName(sessionId: string): string {
  return encodeURIComponent(sessionId);
}

function diffFileName(filePath: string): string {
  return `${createHash("sha256").update(filePath).digest("hex")}.diff`;
}

function readJson<T>(filePath: string): T | undefined {
  try {
    const raw = fs.readFileSync(filePath, "utf8").trim();
    return raw ? JSON.parse(raw) as T : undefined;
  } catch {
    return undefined;
  }
}

async function writeTextAtomic(filePath: string, content: string): Promise<void> {
  await fsPromises.mkdir(path.dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.${process.pid}-${randomUUID()}.tmp`;
  try {
    await fsPromises.writeFile(temporaryPath, content, "utf8");
    await fsPromises.rename(temporaryPath, filePath);
  } finally {
    await fsPromises.rm(temporaryPath, { force: true });
  }
}

function scheduleNextTurn(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

export class SessionInsightPersistence {
  private readonly rootDirectory: string;
  private readonly writeStates = new Map<string, SessionInsightWriteState>();

  constructor(dataDirectoryPath: string) {
    this.rootDirectory = path.join(dataDirectoryPath, "session-insights");
  }

  loadCockpit(sessionId: string): SessionCockpitSnapshot | undefined {
    const snapshot = readJson<SessionCockpitSnapshot>(
      path.join(this.sessionDirectory(sessionId), "cockpit.json"),
    );
    return snapshot?.version === 1 && snapshot.sessionId === sessionId
      ? snapshot
      : undefined;
  }

  saveCockpit(sessionId: string, snapshot: SessionCockpitSnapshot): void {
    this.ensureWriteState(sessionId).cockpitWriter.enqueue(snapshot);
  }

  loadChangeIndex(sessionId: string): SessionChangeIndexSnapshot | undefined {
    const snapshot = readJson<SessionChangeIndexSnapshot>(
      path.join(this.sessionDirectory(sessionId), "changes.json"),
    );
    return snapshot?.version === 1 && snapshot.sessionId === sessionId
      ? snapshot
      : undefined;
  }

  saveChangeIndex(sessionId: string, snapshot: SessionChangeIndexSnapshot): void {
    this.ensureWriteState(sessionId).changesWriter.enqueue(snapshot);
  }

  loadDiff(sessionId: string, filePath: string): string | undefined {
    try {
      return fs.readFileSync(this.diffPath(sessionId, filePath), "utf8");
    } catch {
      return undefined;
    }
  }

  saveDiff(sessionId: string, filePath: string, diff: string): void {
    if (!diff) {
      return;
    }
    const state = this.ensureWriteState(sessionId);
    state.pendingDiffs.set(filePath, diff);
    this.startDiffFlush(sessionId, state);
  }

  async flush(sessionId?: string): Promise<void> {
    const entries = sessionId
      ? [...this.writeStates.entries()].filter(([id]) => id === sessionId)
      : [...this.writeStates.entries()];
    await Promise.all(entries.map(async ([id, state]) => {
      await Promise.all([
        state.cockpitWriter.flush(),
        state.changesWriter.flush(),
      ]);
      while (state.pendingDiffs.size > 0 || state.diffFlush) {
        if (state.pendingDiffs.size > 0 && !state.diffFlush) {
          this.startDiffFlush(id, state);
        }
        const task = state.diffFlush;
        if (!task) {
          break;
        }
        await task;
        if (state.diffFlush === task) {
          state.diffFlush = undefined;
        }
      }
    }));
  }

  async delete(sessionId: string): Promise<void> {
    const state = this.writeStates.get(sessionId);
    if (state) {
      state.accepting = false;
      await this.flush(sessionId);
      await Promise.all([
        state.cockpitWriter.close(),
        state.changesWriter.close(),
      ]);
      this.writeStates.delete(sessionId);
    }
    await fsPromises.rm(this.sessionDirectory(sessionId), {
      recursive: true,
      force: true,
    });
  }

  private ensureWriteState(sessionId: string): SessionInsightWriteState {
    const existing = this.writeStates.get(sessionId);
    if (existing) {
      if (!existing.accepting) {
        throw new Error("session insight writer is closed");
      }
      return existing;
    }
    const directory = this.sessionDirectory(sessionId);
    const onError = (name: string) => (error: unknown) => {
      console.error(
        `[gateway] ${name} 写入失败:`,
        error instanceof Error ? error.message : String(error),
      );
    };
    const created: SessionInsightWriteState = {
      cockpitWriter: new CoalescedJsonWriter({
        filePath: path.join(directory, "cockpit.json"),
        serialize: (snapshot) => JSON.stringify(snapshot),
        onError: onError("会话驾驶舱快照"),
      }),
      changesWriter: new CoalescedJsonWriter({
        filePath: path.join(directory, "changes.json"),
        serialize: (snapshot) => JSON.stringify(snapshot),
        onError: onError("会话改动索引"),
      }),
      pendingDiffs: new Map(),
      accepting: true,
    };
    this.writeStates.set(sessionId, created);
    return created;
  }

  private startDiffFlush(sessionId: string, state: SessionInsightWriteState): void {
    if (state.diffFlush) {
      return;
    }
    const task = this.drainDiffs(sessionId, state);
    state.diffFlush = task;
    void task.finally(() => {
      if (state.diffFlush === task) {
        state.diffFlush = undefined;
      }
      if (state.pendingDiffs.size > 0) {
        this.startDiffFlush(sessionId, state);
      }
    }).catch(() => undefined);
  }

  private async drainDiffs(
    sessionId: string,
    state: SessionInsightWriteState,
  ): Promise<void> {
    await scheduleNextTurn();
    while (state.pendingDiffs.size > 0) {
      const pending = [...state.pendingDiffs.entries()];
      state.pendingDiffs.clear();
      // 顺序写入避免一次会话大批文件更新时制造过量并发磁盘请求。
      for (const [filePath, diff] of pending) {
        await writeTextAtomic(this.diffPath(sessionId, filePath), diff);
      }
    }
  }

  private sessionDirectory(sessionId: string): string {
    return path.join(this.rootDirectory, safeFileName(sessionId));
  }

  private diffPath(sessionId: string, filePath: string): string {
    return path.join(
      this.sessionDirectory(sessionId),
      "diffs",
      diffFileName(filePath),
    );
  }
}
