import type { NotificationOutboxEntry } from "./notification.js";
import {
  NotificationChannelRegistry,
  truncateNotificationSummary,
} from "./notification-channel.js";
import { ScheduleStore } from "./schedule-store.js";

const MAX_ATTEMPTS = 3;
const CHANNEL_RATE_LIMIT_MS = 1_000;
const MAX_SEND_CONCURRENCY = 2;
const MAX_DUE_BATCH = 100;

export interface NotificationOutboxWorkerOptions {
  now?: () => Date;
  random?: () => number;
  setTimer?: (callback: () => void, delayMs: number) => NodeJS.Timeout;
  clearTimer?: (timer: NodeJS.Timeout) => void;
}

function errorCodeOf(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim();
  }
  return "notification_send_failed";
}

function isPermanentError(errorCode: string): boolean {
  return errorCode === "notification_adapter_not_found"
    || errorCode === "notification_channel_disabled"
    || errorCode === "notification_channel_not_found";
}

export class NotificationOutboxWorker {
  private readonly now: () => Date;
  private readonly random: () => number;
  private readonly setTimer: (
    callback: () => void,
    delayMs: number,
  ) => NodeJS.Timeout;
  private readonly clearTimer: (timer: NodeJS.Timeout) => void;
  private readonly lastAttemptAtByChannel = new Map<string, number>();
  private readonly activeChannels = new Set<string>();
  private timer?: NodeJS.Timeout;
  private started = false;
  private processing?: Promise<void>;

  constructor(
    private readonly store: ScheduleStore,
    private readonly registry: NotificationChannelRegistry,
    options: NotificationOutboxWorkerOptions = {},
  ) {
    this.now = options.now ?? (() => new Date());
    this.random = options.random ?? Math.random;
    this.setTimer = options.setTimer ?? ((callback, delayMs) =>
      setTimeout(callback, delayMs));
    this.clearTimer = options.clearTimer ?? clearTimeout;
  }

  start(): void {
    if (this.started) {
      return;
    }
    this.started = true;
    this.scheduleNext(0);
  }

  stop(): void {
    this.started = false;
    if (this.timer) {
      this.clearTimer(this.timer);
      this.timer = undefined;
    }
  }

  async processDue(): Promise<void> {
    if (this.processing) {
      return await this.processing;
    }
    this.processing = this.processDueInternal();
    try {
      await this.processing;
    } finally {
      this.processing = undefined;
    }
  }

  private async processDueInternal(): Promise<void> {
    const due = this.store.listDueOutbox(this.now(), MAX_DUE_BATCH);
    let index = 0;
    const processNext = async (): Promise<void> => {
      while (index < due.length) {
        const entry = due[index];
        index += 1;
        if (entry) {
          await this.processEntry(entry);
        }
      }
    };
    await Promise.all(
      Array.from(
        { length: Math.min(MAX_SEND_CONCURRENCY, due.length) },
        () => processNext(),
      ),
    );
  }

  private async processEntry(entry: NotificationOutboxEntry): Promise<void> {
    const now = this.now();
    const nowMs = now.getTime();
    const lastAttemptAt = this.lastAttemptAtByChannel.get(entry.channelId);
    if (
      this.activeChannels.has(entry.channelId)
      || (lastAttemptAt !== undefined && nowMs - lastAttemptAt < CHANNEL_RATE_LIMIT_MS)
    ) {
      const nextAttemptAt = new Date(
        Math.max((lastAttemptAt ?? nowMs) + CHANNEL_RATE_LIMIT_MS, nowMs + CHANNEL_RATE_LIMIT_MS),
      ).toISOString();
      this.store.updateOutbox(entry.id, (current) => ({
        ...current,
        status: "queued",
        nextAttemptAt,
        updatedAt: now.toISOString(),
      }));
      return;
    }

    const channel = this.store.getChannel(entry.channelId);
    if (!channel) {
      this.finishPermanently(entry, "notification_channel_not_found", now);
      return;
    }

    if (entry.preparationErrorCode) {
      this.finishPermanently(entry, entry.preparationErrorCode, now);
      return;
    }

    this.lastAttemptAtByChannel.set(entry.channelId, nowMs);
    const attemptCount = entry.attemptCount + 1;
    const sending = this.store.updateOutbox(entry.id, (current) => ({
      ...current,
      status: "sending",
      attemptCount,
      updatedAt: now.toISOString(),
    }));
    this.syncRunNotification(sending);

    this.activeChannels.add(entry.channelId);
    try {
      const result = await this.registry.send(channel, {
        scheduleRunId: entry.scheduleRunId,
        scheduleId: entry.scheduleId,
        title: entry.title,
        summary: truncateNotificationSummary(entry.summary, 800),
        content: entry.content,
        sessionId: entry.sessionId,
      }, {
        progress: sending.deliveryProgress,
        onProgress: (deliveryProgress) => {
          this.store.updateOutbox(entry.id, (current) => ({ ...current, deliveryProgress,
            updatedAt: this.now().toISOString() }));
        },
      });
      if (result.success) {
        const deliveredAt = this.now().toISOString();
        const delivered = this.store.updateOutbox(entry.id, (current) => ({
          ...current,
          status: "delivered",
          deliveredAt,
          errorCode: undefined,
          content: undefined,
          deliveryProgress: undefined,
          updatedAt: deliveredAt,
        }));
        this.syncRunNotification(delivered);
        return;
      }
      if (result.errorCode === "ilink_send_in_progress") {
        // 手动测试占用渠道不算投递失败，避免长消息尚未结束就耗尽后续通知重试次数。
        const queued = this.store.updateOutbox(entry.id, (current) => ({ ...current,
          status: "queued", attemptCount: entry.attemptCount, errorCode: undefined,
          nextAttemptAt: new Date(this.now().getTime() + CHANNEL_RATE_LIMIT_MS).toISOString(),
          updatedAt: this.now().toISOString() }));
        this.syncRunNotification(queued);
        return;
      }
      this.finishFailure(
        entry.id,
        result.errorCode ?? "notification_send_failed",
        result.retryable !== false,
      );
    } catch (error) {
      const errorCode = errorCodeOf(error);
      this.finishFailure(entry.id, errorCode, !isPermanentError(errorCode));
    } finally {
      this.activeChannels.delete(entry.channelId);
    }
  }

  private finishFailure(
    entryId: string,
    errorCode: string,
    retryable: boolean,
  ): void {
    const now = this.now();
    const current = this.store.getOutboxEntry(entryId);
    if (!current) {
      return;
    }
    if (!retryable || current.attemptCount >= MAX_ATTEMPTS) {
      this.finishPermanently(current, errorCode, now);
      return;
    }
    const baseDelayMs = 2 ** (current.attemptCount - 1) * 1_000;
    const jitterMs = Math.floor(this.random() * 250);
    const failed = this.store.updateOutbox(entryId, (entry) => ({
      ...entry,
      status: "failed",
      errorCode,
      nextAttemptAt: new Date(
        now.getTime() + baseDelayMs + jitterMs,
      ).toISOString(),
      updatedAt: now.toISOString(),
    }));
    this.syncRunNotification(failed);
  }

  private finishPermanently(
    entry: NotificationOutboxEntry,
    errorCode: string,
    now: Date,
  ): void {
    const abandoned = this.store.updateOutbox(entry.id, (current) => ({
      ...current,
      status: "abandoned",
      errorCode,
      content: undefined,
      deliveryProgress: undefined,
      updatedAt: now.toISOString(),
    }));
    this.syncRunNotification(abandoned);
  }

  private syncRunNotification(entry: NotificationOutboxEntry): void {
    const run = this.store.getRun(entry.scheduleRunId);
    if (!run) {
      return;
    }
    this.store.updateRun(run.id, (current) => {
      const results = [...(current.notificationResults ?? [])];
      const index = results.findIndex((item) => item.channelId === entry.channelId);
      const result = {
        channelId: entry.channelId,
        status: entry.status,
        errorCode: entry.errorCode,
        deliveredAt: entry.deliveredAt,
      };
      if (index >= 0) {
        results[index] = result;
      } else {
        results.push(result);
      }
      return {
        ...current,
        notificationResults: results,
        updatedAt: entry.updatedAt,
      };
    });
  }

  private scheduleNext(delayMs: number): void {
    if (!this.started) {
      return;
    }
    if (this.timer) {
      this.clearTimer(this.timer);
    }
    this.timer = this.setTimer(() => {
      this.timer = undefined;
      void this.processDue().finally(() => this.scheduleNext(1_000));
    }, delayMs);
  }
}
