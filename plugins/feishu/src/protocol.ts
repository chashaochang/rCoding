export const MAX_IPC_BYTES = 64 * 1024;
export const MAX_INBOUND_TEXT_CHARS = 8_000;

export interface PluginChannelConfig {
  channelId: string;
  appId: string;
  appSecret: string;
  domain: "feishu" | "lark";
}

export interface ApprovalCardPayload {
  channelId: string;
  chatId: string;
  title: string;
  sessionName: string;
  projectName?: string;
  summary: string;
  commandPreview?: string;
  fallbackText?: string;
  acceptToken: string;
  declineToken: string;
  openUrl?: string;
}

export interface ApprovalCardUpdatePayload {
  channelId: string;
  chatId: string;
  messageId: string;
  status: "accepted" | "declined" | "expired" | "resolved";
}

export type HostMessage =
  | { type: "initialize"; requestId: string; apiVersion: 1 }
  | { type: "connect-channel"; requestId: string; channel: PluginChannelConfig }
  | { type: "disconnect-channel"; requestId: string; channelId: string }
  | {
      type: "send-notification";
      requestId: string;
      channelId: string;
      chatId: string;
      title: string;
      summary: string;
    }
  | {
      type: "send-message";
      requestId: string;
      channelId: string;
      chatId: string;
      text: string;
    }
  | { type: "send-approval-card"; requestId: string; payload: ApprovalCardPayload }
  | { type: "update-approval-card"; requestId: string; payload: ApprovalCardUpdatePayload }
  | { type: "ping"; requestId: string }
  | { type: "shutdown"; requestId: string };

export interface NormalizedInboundMessage {
  type: "inbound-message";
  channelId: string;
  messageId: string;
  chatId: string;
  chatType: "p2p" | "group";
  senderOpenId: string;
  senderName?: string;
  mentionedBot: boolean;
  text: string;
  receivedAt: string;
}

export type PluginEvent =
  | { type: "ready"; requestId: string; pluginId: "feishu"; apiVersion: 1 }
  | {
      type: "response";
      requestId: string;
      success: boolean;
      messageId?: string;
      errorCode?: string;
      retryable?: boolean;
      botOpenId?: string;
      botName?: string;
    }
  | {
      type: "status";
      channelId: string;
      status: "connecting" | "connected" | "reconnecting" | "offline" | "error";
      errorCode?: string;
    }
  | NormalizedInboundMessage
  | {
      type: "card-action";
      channelId: string;
      chatId: string;
      operatorOpenId: string;
      actionToken: string;
      messageId?: string;
    }
  | { type: "log"; level: "info" | "warn" | "error"; message: string; code?: string }
  | { type: "error"; errorCode: string; channelId?: string; requestId?: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireString(value: unknown, maxChars = 48_000): string {
  if (typeof value !== "string" || value.length === 0 || [...value].length > maxChars) {
    throw new Error("invalid_message");
  }
  return value;
}

function assertSize(value: unknown): void {
  if (Buffer.byteLength(JSON.stringify(value), "utf8") > MAX_IPC_BYTES) {
    throw new Error("message_too_large");
  }
}

export function parseHostMessage(value: unknown): HostMessage {
  assertSize(value);
  if (!isRecord(value) || typeof value.type !== "string") {
    throw new Error("invalid_message");
  }
  const requestId = requireString(value.requestId, 128);
  switch (value.type) {
    case "initialize":
      if (value.apiVersion !== 1) throw new Error("invalid_api_version");
      return { type: "initialize", requestId, apiVersion: 1 };
    case "connect-channel": {
      if (!isRecord(value.channel)) throw new Error("invalid_channel");
      if (value.channel.domain !== "feishu" && value.channel.domain !== "lark") {
        throw new Error("invalid_channel");
      }
      return {
        type: "connect-channel",
        requestId,
        channel: {
          channelId: requireString(value.channel.channelId, 512),
          appId: requireString(value.channel.appId, 256),
          appSecret: requireString(value.channel.appSecret, 512),
          domain: value.channel.domain,
        },
      };
    }
    case "disconnect-channel":
      return { type: "disconnect-channel", requestId, channelId: requireString(value.channelId, 512) };
    case "send-notification":
      return {
        type: "send-notification",
        requestId,
        channelId: requireString(value.channelId, 512),
        chatId: requireString(value.chatId, 512),
        title: requireString(value.title, 256),
        summary: requireString(value.summary),
      };
    case "send-message":
      return {
        type: "send-message",
        requestId,
        channelId: requireString(value.channelId, 512),
        chatId: requireString(value.chatId, 512),
        text: requireString(value.text),
      };
    case "send-approval-card":
      if (!isRecord(value.payload)) throw new Error("invalid_approval_card");
      return { type: "send-approval-card", requestId, payload: value.payload as unknown as ApprovalCardPayload };
    case "update-approval-card":
      if (!isRecord(value.payload)) throw new Error("invalid_approval_card");
      return { type: "update-approval-card", requestId, payload: value.payload as unknown as ApprovalCardUpdatePayload };
    case "ping":
    case "shutdown":
      return { type: value.type, requestId };
    default:
      throw new Error("invalid_message_type");
  }
}

export function sendPluginEvent(event: PluginEvent): void {
  assertSize(event);
  if (typeof process.send === "function" && process.connected) {
    process.send(event);
  }
}
