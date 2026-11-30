import { CHANNEL_PLUGIN_HOST_API_VERSION } from "./channel-plugin-protocol.js";

export const CHANNEL_PLUGIN_MAX_IPC_BYTES = 64 * 1024;
export const CHANNEL_PLUGIN_MAX_INBOUND_TEXT_CHARS = 8_000;
const MAX_ID_CHARS = 512;
const MAX_NAME_CHARS = 256;
const MAX_ERROR_CHARS = 256;
const MAX_OUTBOUND_TEXT_CHARS = 48_000;

export interface FeishuPluginChannel {
  channelId: string;
  appId: string;
  appSecret: string;
  domain: "feishu" | "lark";
}

export interface FeishuApprovalCardPayload {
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

export interface FeishuApprovalCardUpdatePayload {
  channelId: string;
  chatId: string;
  messageId: string;
  status: "accepted" | "declined" | "expired" | "resolved";
}

export type ChannelPluginRequestInput =
  | { type: "connect-channel"; channel: FeishuPluginChannel }
  | { type: "disconnect-channel"; channelId: string }
  | {
      type: "send-notification";
      channelId: string;
      chatId: string;
      title: string;
      summary: string;
    }
  | { type: "send-message"; channelId: string; chatId: string; text: string }
  | { type: "send-approval-card"; payload: FeishuApprovalCardPayload }
  | { type: "update-approval-card"; payload: FeishuApprovalCardUpdatePayload }
  | { type: "ping" }
  | { type: "shutdown" };

export type GatewayToPluginMessage =
  | {
      type: "initialize";
      requestId: string;
      apiVersion: typeof CHANNEL_PLUGIN_HOST_API_VERSION;
    }
  | (ChannelPluginRequestInput & { requestId: string });

export type FeishuPluginConnectionStatus =
  | "connecting"
  | "connected"
  | "reconnecting"
  | "offline"
  | "error";

export interface PluginReadyMessage {
  type: "ready";
  requestId: string;
  pluginId: "feishu";
  apiVersion: typeof CHANNEL_PLUGIN_HOST_API_VERSION;
}

export interface PluginResponseMessage {
  type: "response";
  requestId: string;
  success: boolean;
  messageId?: string;
  errorCode?: string;
  retryable?: boolean;
  botOpenId?: string;
  botName?: string;
}

export interface PluginInboundMessage {
  type: "inbound-message";
  channelId: string;
  messageId: string;
  chatId: string;
  chatType: "p2p" | "group";
  senderOpenId: string;
  senderName?: string;
  chatName?: string;
  mentionedBot: boolean;
  text: string;
  receivedAt: string;
}

export interface PluginCardActionMessage {
  type: "card-action";
  channelId: string;
  chatId: string;
  operatorOpenId: string;
  actionToken: string;
  messageId?: string;
}

export type PluginToGatewayEventMessage =
  | {
      type: "status";
      channelId: string;
      status: FeishuPluginConnectionStatus;
      errorCode?: string;
    }
  | PluginInboundMessage
  | PluginCardActionMessage
  | {
      type: "log";
      level: "info" | "warn" | "error";
      message: string;
      code?: string;
    }
  | {
      type: "error";
      errorCode: string;
      channelId?: string;
      requestId?: string;
    };

export type PluginToGatewayMessage =
  | PluginReadyMessage
  | PluginResponseMessage
  | PluginToGatewayEventMessage;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertMessageSize(value: unknown): void {
  let serialized: string;
  try {
    serialized = JSON.stringify(value);
  } catch {
    throw new Error("channel_plugin_message_invalid");
  }
  if (Buffer.byteLength(serialized, "utf8") > CHANNEL_PLUGIN_MAX_IPC_BYTES) {
    throw new Error("channel_plugin_message_too_large");
  }
}

function assertExactKeys(
  value: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[] = [],
): void {
  const allowed = new Set([...required, ...optional]);
  if (
    required.some((key) => !(key in value))
    || Object.keys(value).some((key) => !allowed.has(key))
  ) {
    throw new Error("channel_plugin_message_fields_invalid");
  }
}

function requiredString(
  value: unknown,
  errorCode: string,
  maxChars = MAX_ID_CHARS,
): string {
  if (typeof value !== "string" || value.length === 0 || [...value].length > maxChars) {
    throw new Error(errorCode);
  }
  return value;
}

function optionalString(
  value: unknown,
  errorCode: string,
  maxChars = MAX_NAME_CHARS,
): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  return requiredString(value, errorCode, maxChars);
}

function requiredBoolean(value: unknown): boolean {
  if (typeof value !== "boolean") {
    throw new Error("channel_plugin_message_fields_invalid");
  }
  return value;
}

function requiredRequestId(value: unknown): string {
  return requiredString(value, "channel_plugin_request_id_invalid", 128);
}

function parseFeishuChannel(value: unknown): FeishuPluginChannel {
  if (!isRecord(value)) {
    throw new Error("channel_plugin_channel_invalid");
  }
  assertExactKeys(value, ["channelId", "appId", "appSecret", "domain"]);
  if (value.domain !== "feishu" && value.domain !== "lark") {
    throw new Error("channel_plugin_channel_invalid");
  }
  return {
    channelId: requiredString(value.channelId, "channel_plugin_channel_invalid"),
    appId: requiredString(value.appId, "channel_plugin_channel_invalid", 256),
    appSecret: requiredString(value.appSecret, "channel_plugin_channel_invalid", 512),
    domain: value.domain,
  };
}

function parseApprovalCard(value: unknown): FeishuApprovalCardPayload {
  if (!isRecord(value)) {
    throw new Error("channel_plugin_approval_card_invalid");
  }
  assertExactKeys(
    value,
    [
      "channelId",
      "chatId",
      "title",
      "sessionName",
      "summary",
      "acceptToken",
      "declineToken",
    ],
    ["projectName", "commandPreview", "fallbackText", "openUrl"],
  );
  return {
    channelId: requiredString(value.channelId, "channel_plugin_approval_card_invalid"),
    chatId: requiredString(value.chatId, "channel_plugin_approval_card_invalid"),
    title: requiredString(value.title, "channel_plugin_approval_card_invalid", 256),
    sessionName: requiredString(value.sessionName, "channel_plugin_approval_card_invalid", 256),
    projectName: optionalString(value.projectName, "channel_plugin_approval_card_invalid", 256),
    summary: requiredString(value.summary, "channel_plugin_approval_card_invalid", 2_000),
    commandPreview: optionalString(value.commandPreview, "channel_plugin_approval_card_invalid", 2_000),
    fallbackText: optionalString(value.fallbackText, "channel_plugin_approval_card_invalid", 500),
    acceptToken: requiredString(value.acceptToken, "channel_plugin_approval_card_invalid", 4_096),
    declineToken: requiredString(value.declineToken, "channel_plugin_approval_card_invalid", 4_096),
    openUrl: optionalString(value.openUrl, "channel_plugin_approval_card_invalid", 2_048),
  };
}

function parseApprovalCardUpdate(value: unknown): FeishuApprovalCardUpdatePayload {
  if (!isRecord(value)) {
    throw new Error("channel_plugin_approval_card_invalid");
  }
  assertExactKeys(value, ["channelId", "chatId", "messageId", "status"]);
  if (![
    "accepted",
    "declined",
    "expired",
    "resolved",
  ].includes(String(value.status))) {
    throw new Error("channel_plugin_approval_card_invalid");
  }
  return {
    channelId: requiredString(value.channelId, "channel_plugin_approval_card_invalid"),
    chatId: requiredString(value.chatId, "channel_plugin_approval_card_invalid"),
    messageId: requiredString(value.messageId, "channel_plugin_approval_card_invalid"),
    status: value.status as FeishuApprovalCardUpdatePayload["status"],
  };
}

export function validateGatewayToPluginMessage(
  value: unknown,
): GatewayToPluginMessage {
  assertMessageSize(value);
  if (!isRecord(value) || typeof value.type !== "string") {
    throw new Error("channel_plugin_message_type_invalid");
  }
  const requestId = requiredRequestId(value.requestId);
  switch (value.type) {
    case "initialize":
      assertExactKeys(value, ["type", "requestId", "apiVersion"]);
      if (value.apiVersion !== CHANNEL_PLUGIN_HOST_API_VERSION) {
        throw new Error("channel_plugin_api_version_invalid");
      }
      return { type: "initialize", requestId, apiVersion: value.apiVersion };
    case "connect-channel":
      assertExactKeys(value, ["type", "requestId", "channel"]);
      return { type: "connect-channel", requestId, channel: parseFeishuChannel(value.channel) };
    case "disconnect-channel":
      assertExactKeys(value, ["type", "requestId", "channelId"]);
      return {
        type: "disconnect-channel",
        requestId,
        channelId: requiredString(value.channelId, "channel_plugin_channel_invalid"),
      };
    case "send-notification":
      assertExactKeys(value, ["type", "requestId", "channelId", "chatId", "title", "summary"]);
      return {
        type: "send-notification",
        requestId,
        channelId: requiredString(value.channelId, "channel_plugin_channel_invalid"),
        chatId: requiredString(value.chatId, "channel_plugin_chat_invalid"),
        title: requiredString(value.title, "channel_plugin_text_invalid", 256),
        summary: requiredString(value.summary, "channel_plugin_text_invalid", MAX_OUTBOUND_TEXT_CHARS),
      };
    case "send-message":
      assertExactKeys(value, ["type", "requestId", "channelId", "chatId", "text"]);
      return {
        type: "send-message",
        requestId,
        channelId: requiredString(value.channelId, "channel_plugin_channel_invalid"),
        chatId: requiredString(value.chatId, "channel_plugin_chat_invalid"),
        text: requiredString(value.text, "channel_plugin_text_invalid", MAX_OUTBOUND_TEXT_CHARS),
      };
    case "send-approval-card":
      assertExactKeys(value, ["type", "requestId", "payload"]);
      return { type: "send-approval-card", requestId, payload: parseApprovalCard(value.payload) };
    case "update-approval-card":
      assertExactKeys(value, ["type", "requestId", "payload"]);
      return { type: "update-approval-card", requestId, payload: parseApprovalCardUpdate(value.payload) };
    case "ping":
    case "shutdown":
      assertExactKeys(value, ["type", "requestId"]);
      return { type: value.type, requestId };
    default:
      throw new Error("channel_plugin_message_type_invalid");
  }
}

function baseInboundMessage(value: Record<string, unknown>): Omit<PluginInboundMessage, "type"> {
  assertExactKeys(
    value,
    [
      "type",
      "channelId",
      "messageId",
      "chatId",
      "chatType",
      "senderOpenId",
      "mentionedBot",
      "text",
      "receivedAt",
    ],
    ["senderName", "chatName"],
  );
  if (value.chatType !== "p2p" && value.chatType !== "group") {
    throw new Error("channel_plugin_chat_type_invalid");
  }
  if (typeof value.text !== "string" || value.text.length === 0) {
    throw new Error("channel_plugin_text_invalid");
  }
  const text = value.text;
  if ([...text].length > CHANNEL_PLUGIN_MAX_INBOUND_TEXT_CHARS) {
    throw new Error("channel_plugin_text_too_long");
  }
  if (!Number.isFinite(Date.parse(String(value.receivedAt)))) {
    throw new Error("channel_plugin_timestamp_invalid");
  }
  const senderName = optionalString(
    value.senderName,
    "channel_plugin_sender_invalid",
  );
  const chatName = optionalString(value.chatName, "channel_plugin_chat_invalid");
  return {
    channelId: requiredString(value.channelId, "channel_plugin_channel_invalid"),
    messageId: requiredString(value.messageId, "channel_plugin_message_id_invalid"),
    chatId: requiredString(value.chatId, "channel_plugin_chat_invalid"),
    chatType: value.chatType,
    senderOpenId: requiredString(value.senderOpenId, "channel_plugin_sender_invalid"),
    ...(senderName === undefined ? {} : { senderName }),
    ...(chatName === undefined ? {} : { chatName }),
    mentionedBot: requiredBoolean(value.mentionedBot),
    text,
    receivedAt: String(value.receivedAt),
  };
}

export function parsePluginToGatewayMessage(
  value: unknown,
): PluginToGatewayMessage {
  assertMessageSize(value);
  if (!isRecord(value) || typeof value.type !== "string") {
    throw new Error("channel_plugin_message_type_invalid");
  }
  switch (value.type) {
    case "ready": {
      assertExactKeys(value, ["type", "requestId", "pluginId", "apiVersion"]);
      if (value.pluginId !== "feishu" || value.apiVersion !== CHANNEL_PLUGIN_HOST_API_VERSION) {
        throw new Error("channel_plugin_handshake_invalid");
      }
      return {
        type: "ready",
        requestId: requiredRequestId(value.requestId),
        pluginId: "feishu",
        apiVersion: value.apiVersion,
      };
    }
    case "response": {
      assertExactKeys(
        value,
        ["type", "requestId", "success"],
        ["messageId", "errorCode", "retryable", "botOpenId", "botName"],
      );
      if (typeof value.success !== "boolean") {
        throw new Error("channel_plugin_response_invalid");
      }
      if (value.retryable !== undefined && typeof value.retryable !== "boolean") {
        throw new Error("channel_plugin_response_invalid");
      }
      return {
        type: "response",
        requestId: requiredRequestId(value.requestId),
        success: value.success,
        messageId: optionalString(value.messageId, "channel_plugin_response_invalid"),
        errorCode: optionalString(value.errorCode, "channel_plugin_response_invalid", MAX_ERROR_CHARS),
        retryable: value.retryable,
        botOpenId: optionalString(value.botOpenId, "channel_plugin_response_invalid"),
        botName: optionalString(value.botName, "channel_plugin_response_invalid"),
      };
    }
    case "status": {
      assertExactKeys(value, ["type", "channelId", "status"], ["errorCode"]);
      if (!["connecting", "connected", "reconnecting", "offline", "error"].includes(String(value.status))) {
        throw new Error("channel_plugin_status_invalid");
      }
      return {
        type: "status",
        channelId: requiredString(value.channelId, "channel_plugin_channel_invalid"),
        status: value.status as FeishuPluginConnectionStatus,
        errorCode: optionalString(value.errorCode, "channel_plugin_status_invalid", MAX_ERROR_CHARS),
      };
    }
    case "inbound-message":
      return { type: "inbound-message", ...baseInboundMessage(value) };
    case "card-action": {
      assertExactKeys(
        value,
        ["type", "channelId", "chatId", "operatorOpenId", "actionToken"],
        ["messageId"],
      );
      return {
        type: "card-action",
        channelId: requiredString(value.channelId, "channel_plugin_channel_invalid"),
        chatId: requiredString(value.chatId, "channel_plugin_chat_invalid"),
        operatorOpenId: requiredString(value.operatorOpenId, "channel_plugin_sender_invalid"),
        actionToken: requiredString(value.actionToken, "channel_plugin_action_invalid", 4_096),
        messageId: optionalString(value.messageId, "channel_plugin_message_id_invalid"),
      };
    }
    case "log": {
      assertExactKeys(value, ["type", "level", "message"], ["code"]);
      if (![
        "info",
        "warn",
        "error",
      ].includes(String(value.level))) {
        throw new Error("channel_plugin_log_invalid");
      }
      return {
        type: "log",
        level: value.level as "info" | "warn" | "error",
        message: requiredString(value.message, "channel_plugin_log_invalid", 1_000),
        code: optionalString(value.code, "channel_plugin_log_invalid", MAX_ERROR_CHARS),
      };
    }
    case "error": {
      assertExactKeys(value, ["type", "errorCode"], ["channelId", "requestId"]);
      return {
        type: "error",
        errorCode: requiredString(value.errorCode, "channel_plugin_error_invalid", MAX_ERROR_CHARS),
        channelId: optionalString(value.channelId, "channel_plugin_error_invalid"),
        requestId: optionalString(value.requestId, "channel_plugin_error_invalid", 128),
      };
    }
    default:
      throw new Error("channel_plugin_message_type_invalid");
  }
}
