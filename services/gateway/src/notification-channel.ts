import type {
  NotificationChannel,
  NotificationChannelType,
  NotificationDeliveryProgress,
} from "./notification.js";

export interface NotificationEvent {
  scheduleRunId: string;
  scheduleId: string;
  title: string;
  summary: string;
  sessionId?: string;
  content?: string;
}

export interface NotificationDeliveryResult {
  success: boolean;
  messageId?: string;
  errorCode?: string;
  retryable?: boolean;
  upstreamCode?: number;
}

export interface NotificationDeliveryOptions {
  progress?: NotificationDeliveryProgress;
  onProgress?: (progress: NotificationDeliveryProgress) => void;
}

export interface NotificationChannelAdapter {
  readonly type: NotificationChannelType;
  send(
    channel: NotificationChannel,
    event: NotificationEvent,
    options?: NotificationDeliveryOptions,
  ): Promise<NotificationDeliveryResult>;
  test(channel: NotificationChannel): Promise<NotificationDeliveryResult>;
}

export class NotificationChannelRegistry {
  private readonly adapters = new Map<
    NotificationChannelType,
    NotificationChannelAdapter
  >();

  constructor(adapters: NotificationChannelAdapter[] = []) {
    for (const adapter of adapters) {
      this.register(adapter);
    }
  }

  register(adapter: NotificationChannelAdapter): void {
    if (this.adapters.has(adapter.type)) {
      throw new Error("notification_adapter_already_registered");
    }
    this.adapters.set(adapter.type, adapter);
  }

  has(type: NotificationChannelType): boolean {
    return this.adapters.has(type);
  }

  async send(
    channel: NotificationChannel,
    event: NotificationEvent,
    options?: NotificationDeliveryOptions,
  ): Promise<NotificationDeliveryResult> {
    if (!channel.enabled) {
      throw new Error("notification_channel_disabled");
    }
    const adapter = this.adapters.get(channel.type);
    if (!adapter) {
      throw new Error("notification_adapter_not_found");
    }
    return await adapter.send(channel, event, options);
  }

  async test(
    channel: NotificationChannel,
  ): Promise<NotificationDeliveryResult> {
    if (!channel.enabled) {
      throw new Error("notification_channel_disabled");
    }
    const adapter = this.adapters.get(channel.type);
    if (!adapter) {
      throw new Error("notification_adapter_not_found");
    }
    return await adapter.test(channel);
  }
}

export function truncateNotificationSummary(
  value: string,
  maxChars = 800,
): string {
  const normalized = value.trim();
  const codePoints = [...normalized];
  if (codePoints.length <= maxChars) {
    return normalized;
  }
  if (maxChars <= 1) {
    return "…".slice(0, Math.max(0, maxChars));
  }
  return `${codePoints.slice(0, maxChars - 1).join("")}…`;
}
