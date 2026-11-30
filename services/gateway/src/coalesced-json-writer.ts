import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

export interface CoalescedJsonWriterDependencies {
  mkdir?: (directoryPath: string) => Promise<void>;
  writeFile?: (filePath: string, payload: string) => Promise<void>;
  rename?: (sourcePath: string, targetPath: string) => Promise<void>;
  schedule?: () => Promise<void>;
}

export interface CoalescedJsonWriterOptions<T> {
  filePath: string;
  serialize: (value: T) => string;
  onError?: (error: unknown) => void;
  dependencies?: CoalescedJsonWriterDependencies;
}

function scheduleNextEventLoopTurn(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

export class CoalescedJsonWriter<T> {
  private readonly temporaryPath: string;
  private readonly mkdir: (directoryPath: string) => Promise<void>;
  private readonly writeFile: (filePath: string, payload: string) => Promise<void>;
  private readonly rename: (sourcePath: string, targetPath: string) => Promise<void>;
  private readonly schedule: () => Promise<void>;
  private running?: Promise<void>;
  private pendingValue?: T;
  private hasPendingValue = false;
  private acceptingUpdates = true;

  constructor(private readonly options: CoalescedJsonWriterOptions<T>) {
    this.temporaryPath = `${options.filePath}.${process.pid}-${randomUUID()}.tmp`;
    this.mkdir = options.dependencies?.mkdir
      ?? ((directoryPath) => fs.mkdir(directoryPath, { recursive: true }).then(() => undefined));
    this.writeFile = options.dependencies?.writeFile
      ?? ((filePath, payload) => fs.writeFile(filePath, payload, "utf8"));
    this.rename = options.dependencies?.rename ?? fs.rename;
    this.schedule = options.dependencies?.schedule ?? scheduleNextEventLoopTurn;
  }

  enqueue(value: T): void {
    if (!this.acceptingUpdates) {
      throw new Error("writer is closed");
    }
    this.pendingValue = value;
    this.hasPendingValue = true;
    this.startDrainInBackground();
  }

  async flush(): Promise<void> {
    while (true) {
      const task = this.running
        ?? (this.hasPendingValue ? this.startDrain() : undefined);
      if (!task) {
        return;
      }
      await task;
    }
  }

  async close(): Promise<void> {
    this.acceptingUpdates = false;
    await this.flush();
  }

  private startDrainInBackground(): void {
    if (this.running) {
      return;
    }
    void this.startDrain().catch(() => undefined);
  }

  private startDrain(): Promise<void> {
    if (this.running) {
      return this.running;
    }
    const task = this.drain();
    this.running = task;
    void task.then(
      () => this.finishDrain(task),
      (error) => this.failDrain(task, error),
    );
    return task;
  }

  private finishDrain(task: Promise<void>): void {
    if (this.running !== task) {
      return;
    }
    this.running = undefined;
    if (this.hasPendingValue) {
      this.startDrainInBackground();
    }
  }

  private failDrain(task: Promise<void>, error: unknown): void {
    if (this.running === task) {
      this.running = undefined;
    }
    try {
      this.options.onError?.(error);
    } catch {
      // 错误观察器不能阻断后续显式 flush 重试。
    }
  }

  private async drain(): Promise<void> {
    // 先让出当前调用栈，同一轮高频 mutation 只序列化最新快照。
    await this.schedule();
    while (this.hasPendingValue) {
      const value = this.pendingValue as T;
      this.pendingValue = undefined;
      this.hasPendingValue = false;
      try {
        const payload = this.options.serialize(value);
        await this.mkdir(path.dirname(this.options.filePath));
        await this.writeFile(this.temporaryPath, payload);
        await this.rename(this.temporaryPath, this.options.filePath);
      } catch (error) {
        if (!this.hasPendingValue) {
          this.pendingValue = value;
          this.hasPendingValue = true;
        }
        throw error;
      }
    }
  }
}
