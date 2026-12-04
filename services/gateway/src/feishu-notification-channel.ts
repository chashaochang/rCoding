import type {
  NotificationChannelAdapter,
  NotificationDeliveryResult,
  NotificationEvent,
} from "./notification-channel.js";
import type { NotificationChannel } from "./notification.js";

export interface FeishuNotificationHost {
  isInstalled(): boolean;
  sendNotification(
    channelId: string,
    chatId: string,
    title: string,
    summary: string,
  ): Promise<NotificationDeliveryResult>;
  sendMessage(
    channelId: string,
    chatId: string,
    text: string,
  ): Promise<NotificationDeliveryResult>;
}

export class FeishuNotificationChannelAdapter
  implements NotificationChannelAdapter {
  readonly type = "feishu" as const;

  constructor(private readonly host: FeishuNotificationHost) {}

  async send(
    channel: NotificationChannel,
    event: NotificationEvent,
  ): Promise<NotificationDeliveryResult> {
    const unavailable = this.validate(channel);
    if (unavailable) return unavailable;
    return await this.host.sendNotification(
      channel.id,
      channel.recipientId!,
      event.title,
      event.summary,
    );
  }

  async test(channel: NotificationChannel): Promise<NotificationDeliveryResult> {
    const unavailable = this.validate(channel);
    if (unavailable) return unavailable;
    return await this.host.sendMessage(
      channel.id,
      channel.recipientId!,
      "rCoding 飞书通知渠道连接正常。",
    );
  }

  private validate(
    channel: NotificationChannel,
  ): NotificationDeliveryResult | undefined {
    if (!this.host.isInstalled()) {
      return {
        success: false,
        errorCode: "feishu_plugin_not_installed",
        retryable: false,
      };
    }
    if (channel.status !== "connected") {
      return {
        success: false,
        errorCode: "feishu_channel_offline",
        retryable: true,
      };
    }
    if (!channel.recipientId?.trim()) {
      return {
        success: false,
        errorCode: "feishu_recipient_missing",
        retryable: false,
      };
    }
    return undefined;
  }
}

