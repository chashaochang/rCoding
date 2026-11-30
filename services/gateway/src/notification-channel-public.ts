import { publicFeishuChannelConfig } from "./feishu-channel-config.js";
import type { NotificationChannel } from "./notification.js";
import { ilinkNeedsUserMessage } from "./ilink-channel-state.js";

export function publicNotificationChannel(
  channel: NotificationChannel,
): Record<string, unknown> {
  const accountId = channel.accountId?.trim();
  return {
    id: channel.id,
    type: channel.type,
    name: channel.name,
    enabled: channel.enabled,
    status: channel.status,
    recipientConfigured: Boolean(channel.recipientId?.trim()),
    ...(channel.type === "ilink" ? { needsUserMessage: ilinkNeedsUserMessage(channel) } : {}),
    accountIdMasked: accountId
      ? `${accountId.slice(0, 3)}***${accountId.slice(-2)}`
      : undefined,
    ...(channel.type === "feishu" && channel.feishu
      ? { feishu: publicFeishuChannelConfig(channel.feishu) }
      : {}),
    lastConnectedAt: channel.lastConnectedAt,
    lastErrorCode: channel.lastErrorCode,
    lastDeliveryAt: channel.lastDeliveryAt,
    lastDeliveryErrorCode: channel.lastDeliveryErrorCode,
    lastDeliveryUpstreamCode: channel.lastDeliveryUpstreamCode,
    createdAt: channel.createdAt,
    updatedAt: channel.updatedAt,
  };
}
