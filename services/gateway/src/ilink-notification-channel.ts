import { createHash, randomUUID } from "node:crypto";
import type {
  NotificationChannelAdapter,
  NotificationDeliveryResult,
  NotificationDeliveryOptions,
  NotificationEvent,
} from "./notification-channel.js";
import type { NotificationChannel } from "./notification.js";
import type {
  IlinkCredentials,
  IlinkSendResult,
  IlinkUpdateResult,
} from "./ilink-client.js";
import { ScheduleStore } from "./schedule-store.js";
import { splitIlinkText } from "./ilink-text-chunks.js";
import { credentialsOf, sameIlinkIdentity, ilinkErrorCode } from "./ilink-channel-state.js";
export { IlinkManagedWorker, type IlinkManagedWorkerOptions } from "./ilink-managed-worker.js";

export interface IlinkClientLike {
  sendText(input: {
    credentials: IlinkCredentials;
    recipientId: string;
    text: string;
    contextToken?: string;
    clientId: string;
  }): Promise<IlinkSendResult>;
  getUpdates(
    credentials: IlinkCredentials,
    syncCursor?: string,
    signal?: AbortSignal,
  ): Promise<IlinkUpdateResult>;
}

function stableClientId(scheduleRunId: string, channelId: string, index = 0): string {
  return createHash("sha256")
    .update(`${scheduleRunId}\u0000${channelId}${index ? `\u0000${index}` : ""}`)
    .digest("hex")
    .slice(0, 32);
}

export interface IlinkDeliveryLogEntry {
  timestamp: string;
  channelId: string;
  deliveryKind: "schedule" | "test";
  scheduleRunId: string;
  success: boolean;
  errorCode?: string;
  attempts: number;
  contextTokenFallback: boolean;
  chunkCount: number;
  completedChunks: number;
  upstreamCode?: number;
}

export interface IlinkNotificationChannelAdapterOptions {
  now?: () => Date;
  createTestRunId?: () => string;
  log?: (entry: IlinkDeliveryLogEntry) => void;
  sleep?: (delayMs: number) => Promise<void>;
}

export class IlinkNotificationChannelAdapter
  implements NotificationChannelAdapter {
  readonly type = "ilink" as const;

  private readonly now: () => Date;
  private readonly sleep: (delayMs: number) => Promise<void>;
  private readonly sending = new Set<string>();
  private readonly nextSendAt = new Map<string, number>();
  private readonly createTestRunId: () => string;
  private readonly log: (entry: IlinkDeliveryLogEntry) => void;

  constructor(
    private readonly client: IlinkClientLike,
    private readonly store?: ScheduleStore,
    options: IlinkNotificationChannelAdapterOptions = {},
  ) {
    this.now = options.now ?? (() => new Date());
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.createTestRunId = options.createTestRunId ?? randomUUID;
    this.log = options.log ?? ((entry) => {
      console.info("[ilink-delivery]", JSON.stringify(entry));
    });
  }

  async send(
    channel: NotificationChannel,
    event: NotificationEvent,
    options: NotificationDeliveryOptions = {},
  ): Promise<NotificationDeliveryResult> {
    // 同渠道测试与定时发送也串行，避免多段交错；忙时交给既有 outbox 退避。
    if (this.sending.has(channel.id)) return { success: false, errorCode: "ilink_send_in_progress", retryable: true };
    this.sending.add(channel.id);
    const deliveryKind = event.scheduleId === "notification-test" ? "test" : "schedule";
    let attempts = 0;
    let contextTokenFallback = false;
    let chunkCount = 0;
    let completedChunks = 0;
    let result: NotificationDeliveryResult = { success: false, errorCode: "ilink_send_failed" };
    try {
      const credentials = credentialsOf(channel);
      const recipientId = channel.recipientId?.trim();
      if (!credentials || !recipientId) {
        result = { success: false, errorCode: "ilink_credentials_missing", retryable: false };
        return result;
      }
      const text = `${event.title.trim()}\n\n${event.content ?? event.summary}`;
      const chunks = splitIlinkText(text);
      chunkCount = chunks.length;
      const fingerprint = createHash("sha256").update(JSON.stringify([channel.accountId, recipientId, text])).digest("hex");
      const progress = options.progress;
      if (progress && (progress.fingerprint !== fingerprint || progress.chunkCount !== chunkCount
        || !Number.isInteger(progress.nextChunk) || progress.nextChunk < 0 || progress.nextChunk > chunkCount)) {
        result = { success: false, errorCode: "ilink_delivery_changed", retryable: false };
        return result;
      }
      completedChunks = progress?.nextChunk ?? 0;
      for (let index = completedChunks; index < chunks.length; index += 1) {
        const latest = this.store?.getChannel(channel.id) ?? (this.store ? undefined : channel);
        if (!latest?.enabled || !sameIlinkIdentity(latest, channel)) {
          result = { success: false, errorCode: "ilink_channel_changed", retryable: false };
          return result;
        }
        const contextToken = latest.contextTokens?.[recipientId]?.trim() || undefined;
        const clientId = stableClientId(event.scheduleRunId, channel.id, index);
        await this.waitForSend(channel.id);
        if (this.store && !this.isCurrentChannel(channel)) {
          result = { success: false, errorCode: "ilink_channel_changed", retryable: false };
          return result;
        }
        attempts += 1;
        result = await this.client.sendText({ credentials, recipientId, text: chunks[index]!, contextToken, clientId });
        if (contextToken && result.errorCode === "ilink_context_expired") {
          // 仅明确的上下文失效才清理；登录过期需要扫码，不能靠删 context token 修复。
          contextTokenFallback = true;
          this.clearStaleContextToken(channel.id, recipientId, contextToken);
          const current = this.store?.getChannel(channel.id) ?? (this.store ? undefined : channel);
          if (!current?.enabled || !sameIlinkIdentity(current, channel)) {
            result = { success: false, errorCode: "ilink_channel_changed", retryable: false };
            return result;
          }
          const freshContext = current.contextTokens?.[recipientId];
          await this.waitForSend(channel.id);
          if (this.store && !this.isCurrentChannel(channel)) {
            result = { success: false, errorCode: "ilink_channel_changed", retryable: false };
            return result;
          }
          attempts += 1;
          result = await this.client.sendText({ credentials, recipientId, text: chunks[index]!, clientId,
            contextToken: freshContext && freshContext !== contextToken ? freshContext : undefined });
        }
        if (!result.success) return result;
        completedChunks = index + 1;
        // 每次成功确认立即持久化进度，重试或重启只继续后面的段落。
        options.onProgress?.({ fingerprint, nextChunk: completedChunks, chunkCount });
      }
      result = { success: true };
      return result;
    } catch (error) {
      const errorCode = ilinkErrorCode(error);
      result = { success: false, errorCode, retryable: errorCode !== "ilink_message_too_long" };
      return result;
    } finally {
      try {
        this.recordDelivery(channel, result);
        this.writeDeliveryLog({ channelId: channel.id, deliveryKind, scheduleRunId: event.scheduleRunId,
          result, attempts, contextTokenFallback, chunkCount, completedChunks });
      } finally {
        this.sending.delete(channel.id);
      }
    }
  }

  private isCurrentChannel(channel: NotificationChannel): boolean {
    const current = this.store?.getChannel(channel.id);
    return Boolean(current?.enabled && sameIlinkIdentity(current, channel));
  }

  private async waitForSend(channelId: string): Promise<void> {
    const now = this.now().getTime();
    for (const [id, time] of this.nextSendAt) if (time <= now) this.nextSendAt.delete(id);
    const delay = (this.nextSendAt.get(channelId) ?? now) - now;
    if (delay > 0) await this.sleep(delay);
    this.nextSendAt.set(channelId, this.now().getTime() + 1_000);
  }

  private recordDelivery(channel: NotificationChannel, result: NotificationDeliveryResult): void {
    const current = this.store?.getChannel(channel.id);
    if (!current || !sameIlinkIdentity(current, channel)) return;
    this.store?.saveChannel({ ...current, lastDeliveryAt: this.now().toISOString(),
      lastDeliveryErrorCode: result.success ? undefined : result.errorCode,
      lastDeliveryUpstreamCode: result.success ? undefined : result.upstreamCode });
  }

  async test(
    channel: NotificationChannel,
  ): Promise<NotificationDeliveryResult> {
    return await this.send(channel, {
      scheduleRunId: `notification-test-${this.createTestRunId()}`,
      scheduleId: "notification-test",
      title: "rCoding 通知测试",
      summary: "微信通知渠道连接正常。",
    });
  }

  private clearStaleContextToken(
    channelId: string,
    recipientId: string,
    staleContextToken: string,
  ): void {
    const current = this.store?.getChannel(channelId);
    if (current?.contextTokens?.[recipientId] !== staleContextToken) {
      return;
    }
    const contextTokens = { ...current.contextTokens };
    delete contextTokens[recipientId];
    this.store?.saveChannel({
      ...current,
      contextTokens: Object.keys(contextTokens).length > 0
        ? contextTokens
        : undefined,
      updatedAt: this.now().toISOString(),
    });
  }

  private writeDeliveryLog(input: {
    channelId: string;
    deliveryKind: IlinkDeliveryLogEntry["deliveryKind"];
    scheduleRunId: string;
    result: NotificationDeliveryResult;
    attempts: number;
    contextTokenFallback: boolean;
    chunkCount: number;
    completedChunks: number;
  }): void {
    const entry: IlinkDeliveryLogEntry = {
      timestamp: this.now().toISOString(),
      channelId: input.channelId,
      deliveryKind: input.deliveryKind,
      scheduleRunId: input.scheduleRunId,
      success: input.result.success,
      errorCode: input.result.errorCode,
      attempts: input.attempts,
      contextTokenFallback: input.contextTokenFallback,
      chunkCount: input.chunkCount,
      completedChunks: input.completedChunks,
      upstreamCode: input.result.upstreamCode,
    };
    try {
      this.log(entry);
    } catch {
      // 日志写入失败不能改变通知投递结果。
    }
  }
}
