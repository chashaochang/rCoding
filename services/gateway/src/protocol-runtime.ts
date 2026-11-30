import {
  CLIENT_MESSAGE_TYPES,
  type ClientEnvelope,
  type ClientMessage,
  type ClientMessageType,
  type ErrorPayload,
  type GatewayErrorCode,
  type ServerMessage,
} from "./protocol.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isClientMessageType(value: unknown): value is ClientMessageType {
  return typeof value === "string" && CLIENT_MESSAGE_TYPES.includes(value as ClientMessageType);
}

function hasString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

// 这里故意只做最小校验，先把协议入口收拢起来。
// 后续增加文件、终端和 Git 消息时，再按消息类型逐步细化 payload 校验。
export function parseClientMessage(raw: string): { ok: true; message: ClientMessage } | { ok: false; error: ErrorPayload } {
  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    return {
      ok: false,
      error: createErrorPayload("invalid_json", "消息不是合法 JSON"),
    };
  }

  if (!isRecord(parsed)) {
    return {
      ok: false,
      error: createErrorPayload("invalid_message", "消息必须是 JSON 对象"),
    };
  }

  const { type, requestId, timestamp, sessionId, payload } = parsed;

  if (!isClientMessageType(type)) {
    return {
      ok: false,
      error: createErrorPayload("unknown_message_type", "消息类型不受支持", { type }),
    };
  }

  if (!hasString(requestId) || !hasString(timestamp)) {
    return {
      ok: false,
      error: createErrorPayload("invalid_message", "消息缺少 requestId 或 timestamp"),
    };
  }

  if (!isRecord(payload)) {
    return {
      ok: false,
      error: createErrorPayload("invalid_message", "消息 payload 必须是对象"),
    };
  }

  const message: ClientEnvelope<ClientMessageType, Record<string, unknown>> = {
    type,
    requestId,
    timestamp,
    payload,
  };

  if (hasString(sessionId)) {
    message.sessionId = sessionId;
  }

  return {
    ok: true,
    message: message as ClientMessage,
  };
}

export function createErrorPayload(
  code: GatewayErrorCode,
  message: string,
  details?: Record<string, unknown>,
): ErrorPayload {
  return {
    code,
    message,
    details,
  };
}

export function createErrorMessage(requestId: string | undefined, error: ErrorPayload): ServerMessage {
  return {
    type: "error",
    requestId,
    timestamp: new Date().toISOString(),
    payload: error,
  };
}
