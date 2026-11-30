import type { FeishuChannelConfig } from "./feishu-channel-config.js";

export const NOTIFICATION_CHANNEL_TYPES = [
  "ilink",
  "feishu",
  "telegram",
] as const;

export type NotificationChannelType =
  (typeof NOTIFICATION_CHANNEL_TYPES)[number];

export type NotificationChannelStatus =
  | "pending"
  | "connected"
  | "offline"
  | "disabled"
  | "error";

export interface NotificationChannel {
  id: string;
  type: NotificationChannelType;
  name: string;
  enabled: boolean;
  status: NotificationChannelStatus;
  recipientId?: string;
  accountId?: string;
  baseUrl?: string;
  token?: string;
  contextTokens?: Record<string, string>;
  feishu?: FeishuChannelConfig;
  syncCursor?: string;
  lastConnectedAt?: string;
  lastErrorCode?: string;
  lastDeliveryAt?: string;
  lastDeliveryErrorCode?: string;
  lastDeliveryUpstreamCode?: number;
  createdAt: string;
  updatedAt: string;
}

export type NotificationOutboxStatus =
  | "queued"
  | "sending"
  | "delivered"
  | "failed"
  | "abandoned";

export interface NotificationOutboxEntry {
  id: string;
  scheduleRunId: string;
  scheduleId: string;
  channelId: string;
  status: NotificationOutboxStatus;
  title: string;
  summary: string;
  // 完整正文仅供支持分段的渠道使用，终态释放；历史继续保留短摘要。
  content?: string;
  preparationErrorCode?: string;
  deliveryProgress?: NotificationDeliveryProgress;
  sessionId?: string;
  attemptCount: number;
  nextAttemptAt: string;
  errorCode?: string;
  deliveredAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface NotificationDeliveryProgress {
  fingerprint: string;
  nextChunk: number;
  chunkCount: number;
}
