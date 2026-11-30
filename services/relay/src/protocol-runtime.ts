import {
  RELAY_PROTOCOL_VERSION,
  type RelayFrame,
  type RelayHeaders,
} from "./protocol.js";

export interface RelayFrameParseResult {
  ok: boolean;
  frame?: RelayFrame;
  error?: string;
}

const FRAME_TYPES = new Set([
  "gateway-register",
  "gateway-ready",
  "ping",
  "pong",
  "http-request",
  "http-response",
  "cancel-request",
  "stream-open",
  "stream-data",
  "stream-close",
  "error",
]);

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, maxLength: number): value is string {
  return typeof value === "string" && value.length <= maxLength;
}

function id(value: unknown): value is string {
  return text(value, 128) && /^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$/.test(value);
}

function gatewayId(value: unknown): value is string {
  return text(value, 63) && /^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])?$/.test(value);
}

function headers(value: unknown): value is RelayHeaders {
  if (!record(value) || Object.keys(value).length > 64) {
    return false;
  }
  return Object.entries(value).every(([key, item]) => (
    key.length > 0
    && key.length <= 128
    && /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(key)
    && text(item, 16 * 1024)
  ));
}

function validBase64(value: unknown, maxEncodedLength: number): value is string {
  return text(value, maxEncodedLength)
    && value.length % 4 === 0
    && /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value);
}

export function parseRelayFrame(
  raw: string,
  maxFrameBytes: number,
): RelayFrameParseResult {
  if (Buffer.byteLength(raw, "utf8") > maxFrameBytes) {
    return { ok: false, error: "relay_frame_too_large" };
  }

  let decoded: unknown;
  try {
    decoded = JSON.parse(raw);
  } catch {
    return { ok: false, error: "relay_frame_invalid_json" };
  }
  if (!record(decoded) || decoded.version !== RELAY_PROTOCOL_VERSION) {
    return { ok: false, error: "relay_protocol_mismatch" };
  }
  if (typeof decoded.type !== "string" || !FRAME_TYPES.has(decoded.type)) {
    return { ok: false, error: "relay_frame_unknown_type" };
  }
  if (!record(decoded.payload)) {
    return { ok: false, error: "relay_frame_invalid_payload" };
  }

  const payload = decoded.payload;
  switch (decoded.type) {
    case "gateway-register":
      if (
        !gatewayId(payload.gatewayId)
        || !text(payload.token, 512)
        || payload.token.length < 16
        || !text(payload.gatewayVersion, 64)
      ) {
        return { ok: false, error: "relay_gateway_register_invalid" };
      }
      break;
    case "gateway-ready":
      if (!gatewayId(payload.gatewayId)) {
        return { ok: false, error: "relay_gateway_ready_invalid" };
      }
      break;
    case "ping":
    case "pong":
      if (!text(payload.timestamp, 64)) {
        return { ok: false, error: "relay_heartbeat_invalid" };
      }
      break;
    case "http-request":
      if (
        !id(decoded.requestId)
        || !text(payload.method, 16)
        || !/^[A-Z]+$/.test(payload.method)
        || !text(payload.path, 16 * 1024)
        || !payload.path.startsWith("/")
        || payload.path.startsWith("//")
        || !headers(payload.headers)
        || !validBase64(payload.bodyBase64, maxFrameBytes)
      ) {
        return { ok: false, error: "relay_http_request_invalid" };
      }
      break;
    case "http-response":
      if (
        !id(decoded.requestId)
        || !Number.isInteger(payload.statusCode)
        || Number(payload.statusCode) < 100
        || Number(payload.statusCode) > 599
        || !headers(payload.headers)
        || !validBase64(payload.bodyBase64, maxFrameBytes)
      ) {
        return { ok: false, error: "relay_http_response_invalid" };
      }
      break;
    case "cancel-request":
      if (!id(decoded.requestId) || !text(payload.reason, 256)) {
        return { ok: false, error: "relay_cancel_request_invalid" };
      }
      break;
    case "stream-open":
      if (
        !id(decoded.streamId)
        || !text(payload.path, 16 * 1024)
        || !payload.path.startsWith("/")
        || !headers(payload.headers)
      ) {
        return { ok: false, error: "relay_stream_open_invalid" };
      }
      break;
    case "stream-data":
      if (
        !id(decoded.streamId)
        || typeof payload.binary !== "boolean"
        || !validBase64(payload.dataBase64, maxFrameBytes)
      ) {
        return { ok: false, error: "relay_stream_data_invalid" };
      }
      break;
    case "stream-close":
      if (
        !id(decoded.streamId)
        || (payload.code !== undefined && !observedCloseCode(payload.code))
        || (payload.reason !== undefined && !text(payload.reason, 256))
      ) {
        return { ok: false, error: "relay_stream_close_invalid" };
      }
      break;
    case "error":
      if (!text(payload.code, 128) || !text(payload.message, 512)) {
        return { ok: false, error: "relay_error_invalid" };
      }
      break;
  }

  return { ok: true, frame: decoded as unknown as RelayFrame };
}

function observedCloseCode(value: unknown): boolean {
  return Number.isInteger(value) && Number(value) >= 1000 && Number(value) <= 4999;
}
