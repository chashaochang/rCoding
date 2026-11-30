import http from "node:http";
import { randomInt, randomUUID } from "node:crypto";
import WebSocket, { type RawData } from "ws";
import {
  GATEWAY_RELAY_PROTOCOL_VERSION,
  parseGatewayRelayFrame,
  type GatewayRelayFrame,
  type GatewayRelayHeaders,
} from "./relay-protocol.js";
import {
  closeWebSocketSafely,
  normalizeObservedWebSocketCloseCode,
  truncateWebSocketCloseReason,
} from "./websocket-close.js";
import {
  logGatewayRelayWarning,
  redactRelayRequestPath,
} from "./relay-observability.js";

const MAX_BODY_BYTES = 20 * 1024 * 1024;
const MAX_FRAME_BYTES = 28 * 1024 * 1024;
const MAX_BUFFERED_BYTES = 8 * 1024 * 1024;
const CONTROL_FRAME_RESERVE_BYTES = 64 * 1024;
const MAX_ACTIVE_REQUESTS = 20;
const MAX_ACTIVE_STREAMS = 5;
const LOOPBACK_REQUEST_TIMEOUT_MS = 120_000;
const LOOPBACK_HANDSHAKE_TIMEOUT_MS = 15_000;
const LOOPBACK_WEBSOCKET_PATHS = new Set(["/ws", "/console-ws"]);
const ALLOWED_HTTP_METHODS = new Set([
  "GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS",
]);
const BLOCKED_HEADERS = new Set([
  "connection",
  "host",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "forwarded",
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-port",
  "x-forwarded-proto",
]);
// Relay 会先删掉客户端自带的转发头再写入可信值，这几个头允许随转发请求带到本机回环。
const RELAY_TRUSTED_REQUEST_HEADERS = new Set([
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-proto",
]);

export type RelayWebSocketConnector = (url: string) => WebSocket;
export type LoopbackWebSocketConnector = (
  url: string,
  headers: GatewayRelayHeaders,
) => WebSocket;
export type RelayReconnectDelay = (attempt: number, authenticationFailed: boolean) => number;
export type GatewayRelayConnectionState =
  | "stopped"
  | "connecting"
  | "registering"
  | "connected"
  | "reconnecting"
  | "authentication_failed";
type QueuedStreamData = { data: Buffer; binary: boolean };
type RelaySendResult =
  | { ok: true; bytes: number }
  | {
      ok: false;
      reason: "disconnected" | "too_large" | "backpressure";
      bytes: number;
      bufferedBytes: number;
    };

export interface GatewayRelayClientConfig {
  relayUrl: string;
  gatewayId: string;
  gatewayToken: string;
  gatewayVersion: string;
  gatewayPort: number;
}

export class GatewayRelayClient {
  private socket: WebSocket | undefined;
  private reconnectTimer: NodeJS.Timeout | undefined;
  private reconnectAttempt = 0;
  private stopped = true;
  private registered = false;
  private authenticationFailed = false;
  private connectionState: GatewayRelayConnectionState = "stopped";
  private readonly requests = new Map<string, http.ClientRequest>();
  private readonly streams = new Map<string, WebSocket>();
  private readonly queuedStreamData = new Map<string, QueuedStreamData[]>();
  private readonly queuedStreamBytes = new Map<string, number>();

  constructor(
    private readonly config: GatewayRelayClientConfig,
    private readonly connector: RelayWebSocketConnector = (url) => new WebSocket(url, {
      maxPayload: MAX_FRAME_BYTES,
    }),
    private readonly reconnectDelay: RelayReconnectDelay = defaultReconnectDelay,
    private readonly loopbackConnector: LoopbackWebSocketConnector = (url, headers) => new WebSocket(url, {
      headers,
      maxPayload: MAX_FRAME_BYTES,
      handshakeTimeout: LOOPBACK_HANDSHAKE_TIMEOUT_MS,
    }),
  ) {}

  start(): void {
    if (!this.stopped) {
      return;
    }
    this.stopped = false;
    this.connectionState = "connecting";
    this.connect();
  }

  getConnectionState(): GatewayRelayConnectionState {
    return this.connectionState;
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.registered = false;
    this.connectionState = "stopped";
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = undefined;
    }
    for (const request of this.requests.values()) {
      request.destroy(new Error("gateway_relay_stopped"));
    }
    this.requests.clear();
    for (const stream of this.streams.values()) {
      closeRelaySocket(stream, 1001, "gateway_relay_stopped", "停止本地转发");
    }
    this.streams.clear();
    this.queuedStreamData.clear();
    this.queuedStreamBytes.clear();
    const socket = this.socket;
    this.socket = undefined;
    if (socket && socket.readyState !== WebSocket.CLOSED) {
      closeRelaySocket(socket, 1000, "gateway_relay_stopped", "停止 Relay 控制连接");
    }
  }

  private connect(): void {
    if (this.stopped || this.socket) {
      return;
    }
    const connectionId = randomUUID();
    let socket: WebSocket;
    try {
      socket = this.connector(this.config.relayUrl);
    } catch (error) {
      this.connectionState = "reconnecting";
      this.scheduleReconnect();
      logGatewayRelayWarning("control_connection_create_failed", {
        gatewayId: this.config.gatewayId,
        connectionId,
      }, error);
      return;
    }
    this.socket = socket;
    socket.on("open", () => {
      this.authenticationFailed = false;
      this.connectionState = "registering";
      this.send({
        version: GATEWAY_RELAY_PROTOCOL_VERSION,
        type: "gateway-register",
        payload: {
          gatewayId: this.config.gatewayId,
          token: this.config.gatewayToken,
          gatewayVersion: this.config.gatewayVersion,
        },
      });
    });
    socket.on("message", (data, isBinary) => {
      if (isBinary) {
        closeRelaySocket(socket, 1003, "binary_relay_frame_not_supported", "拒绝二进制控制帧");
        return;
      }
      const frame = parseGatewayRelayFrame(rawDataToBuffer(data).toString("utf8"));
      if (!frame) {
        closeRelaySocket(socket, 1008, "relay_frame_invalid", "拒绝非法 Relay 帧");
        return;
      }
      void this.handleFrame(frame, connectionId).catch((error: unknown) => {
        this.handleFrameFailure(frame, connectionId, error);
      });
    });
    socket.on("close", (code, reason) => {
      if (this.socket === socket) {
        this.socket = undefined;
      }
      this.registered = false;
      if (code === 1008 && reason.toString().includes("authentication")) {
        this.authenticationFailed = true;
      }
      this.connectionState = this.stopped
        ? "stopped"
        : this.authenticationFailed
          ? "authentication_failed"
          : "reconnecting";
      this.closeLoopbackResources("relay_disconnected");
      this.scheduleReconnect();
    });
    socket.on("error", (error) => {
      logGatewayRelayWarning("control_connection_error", {
        gatewayId: this.config.gatewayId,
        connectionId,
      }, error);
    });
  }

  private async handleFrame(
    frame: GatewayRelayFrame,
    connectionId: string,
  ): Promise<void> {
    if (frame.type === "gateway-ready") {
      if (frame.payload.gatewayId !== this.config.gatewayId) {
        if (this.socket) {
          closeRelaySocket(this.socket, 1008, "relay_gateway_id_mismatch", "拒绝错误 Gateway ID");
        }
        return;
      }
      this.registered = true;
      this.reconnectAttempt = 0;
      this.connectionState = "connected";
      return;
    }
    if (frame.type === "ping") {
      this.send({
        version: GATEWAY_RELAY_PROTOCOL_VERSION,
        type: "pong",
        payload: { timestamp: String(frame.payload.timestamp ?? new Date().toISOString()) },
      });
      return;
    }
    if (!this.registered) {
      if (this.socket) {
        closeRelaySocket(this.socket, 1008, "relay_registration_incomplete", "拒绝未注册 Relay 帧");
      }
      return;
    }
    switch (frame.type) {
      case "http-request":
        await this.handleHttpRequest(frame, connectionId);
        break;
      case "cancel-request":
        if (frame.requestId) {
          this.requests.get(frame.requestId)?.destroy(new Error("relay_request_cancelled"));
        }
        break;
      case "stream-open":
        this.handleStreamOpen(frame, connectionId);
        break;
      case "stream-data":
        this.handleStreamData(frame, connectionId);
        break;
      case "stream-close":
        this.handleStreamClose(frame);
        break;
    }
  }

  private async handleHttpRequest(
    frame: GatewayRelayFrame,
    connectionId: string,
  ): Promise<void> {
    if (!frame.requestId) {
      return;
    }
    if (this.requests.has(frame.requestId)) {
      if (this.socket) {
        closeRelaySocket(this.socket, 1008, "relay_request_id_duplicate", "拒绝重复请求 ID");
      }
      return;
    }
    if (this.requests.size >= MAX_ACTIVE_REQUESTS) {
      this.sendHttpError(frame.requestId, 503, "relay_gateway_busy", "Gateway 转发请求已达上限。");
      return;
    }
    try {
      const response = await forwardLoopbackHttp({
        frame,
        port: this.config.gatewayPort,
        timeoutMs: LOOPBACK_REQUEST_TIMEOUT_MS,
        onRequest: (request) => this.requests.set(frame.requestId!, request),
      });
      const sendResult = this.send({
        version: GATEWAY_RELAY_PROTOCOL_VERSION,
        type: "http-response",
        requestId: frame.requestId,
        payload: {
          statusCode: response.statusCode,
          headers: response.headers,
          bodyBase64: response.body.toString("base64"),
        },
      }, "data");
      if (!sendResult.ok) {
        const responseTooLarge = sendResult.reason === "too_large";
        this.sendHttpError(
          frame.requestId,
          responseTooLarge ? 413 : 503,
          responseTooLarge ? "relay_response_too_large" : "relay_control_backpressure",
          responseTooLarge
            ? "Gateway 响应超过 Relay 传输限制。"
            : "Gateway Relay 控制通道繁忙，请稍后重试。",
        );
        logGatewayRelayWarning("http_response_isolated", {
          ...this.frameLogContext(frame, connectionId),
          responseBytes: response.body.length,
          bufferedBytes: sendResult.bufferedBytes,
          frameBytes: sendResult.bytes,
          reason: sendResult.reason,
        });
      }
    } catch (error) {
      const responseTooLarge = isErrorMessage(error, "relay_http_response_too_large");
      this.sendHttpError(
        frame.requestId,
        responseTooLarge ? 413 : 502,
        responseTooLarge ? "relay_response_too_large" : "relay_loopback_failed",
        responseTooLarge
          ? "Gateway 响应超过 Relay 传输限制。"
          : "Gateway 本地接口转发失败。",
      );
      logGatewayRelayWarning("http_forward_failed", {
        ...this.frameLogContext(frame, connectionId),
        reason: responseTooLarge ? "response_too_large" : "loopback_failed",
      }, error);
    } finally {
      this.requests.delete(frame.requestId);
    }
  }

  private handleStreamOpen(
    frame: GatewayRelayFrame,
    connectionId: string,
  ): void {
    if (!frame.streamId) {
      return;
    }
    const path = normalizeLoopbackPath(
      frame.payload.path,
      LOOPBACK_WEBSOCKET_PATHS,
    );
    const headers = normalizeHeaders(frame.payload.headers);
    if (!path || !headers) {
      this.sendStreamClose(frame.streamId, 1008, "relay_stream_open_invalid");
      return;
    }
    if (this.streams.has(frame.streamId)) {
      if (this.socket) {
        closeRelaySocket(this.socket, 1008, "relay_stream_id_duplicate", "拒绝重复流 ID");
      }
      return;
    }
    if (this.streams.size >= MAX_ACTIVE_STREAMS) {
      this.sendStreamClose(frame.streamId, 1013, "relay_gateway_busy");
      return;
    }
    let socket: WebSocket;
    try {
      socket = this.loopbackConnector(
        `ws://127.0.0.1:${this.config.gatewayPort}${path}`,
        headers,
      );
    } catch (error) {
      this.sendStreamClose(frame.streamId, 1011, "relay_loopback_stream_failed");
      logGatewayRelayWarning("stream_open_failed", {
        ...this.frameLogContext(frame, connectionId),
        path: redactRelayRequestPath(path),
      }, error);
      return;
    }
    this.streams.set(frame.streamId, socket);
    this.queuedStreamData.set(frame.streamId, []);
    this.queuedStreamBytes.set(frame.streamId, 0);
    socket.on("open", () => {
      const queued = this.queuedStreamData.get(frame.streamId! ) ?? [];
      this.queuedStreamData.delete(frame.streamId!);
      this.queuedStreamBytes.delete(frame.streamId!);
      for (const item of queued) {
        try {
          socket.send(item.data, { binary: item.binary });
        } catch (error) {
          this.failStream(
            frame.streamId!,
            1011,
            "relay_loopback_stream_failed",
            connectionId,
            "stream_queue_flush_failed",
            error,
          );
          break;
        }
      }
    });
    socket.on("message", (data, isBinary) => {
      const buffer = rawDataToBuffer(data);
      if (buffer.length > MAX_BODY_BYTES) {
        this.failStream(
          frame.streamId!,
          1009,
          "relay_stream_payload_too_large",
          connectionId,
          "stream_payload_too_large",
        );
        return;
      }
      const sendResult = this.send({
        version: GATEWAY_RELAY_PROTOCOL_VERSION,
        type: "stream-data",
        streamId: frame.streamId,
        payload: { binary: isBinary, dataBase64: buffer.toString("base64") },
      }, "data");
      if (!sendResult.ok) {
        this.failStream(
          frame.streamId!,
          sendResult.reason === "too_large" ? 1009 : 1013,
          sendResult.reason === "too_large"
            ? "relay_stream_payload_too_large"
            : "relay_control_backpressure",
          connectionId,
          "stream_send_isolated",
          undefined,
          sendResult,
        );
      }
    });
    socket.on("close", (code, reason) => {
      if (this.streams.get(frame.streamId!) !== socket) {
        return;
      }
      this.streams.delete(frame.streamId!);
      this.queuedStreamData.delete(frame.streamId!);
      this.queuedStreamBytes.delete(frame.streamId!);
      this.sendStreamClose(frame.streamId!, code, reason.toString() || "gateway_stream_closed");
    });
    socket.on("error", (error) => {
      logGatewayRelayWarning("loopback_stream_error", {
        ...this.frameLogContext(frame, connectionId),
        path: redactRelayRequestPath(path),
      }, error);
    });
  }

  private handleStreamData(
    frame: GatewayRelayFrame,
    connectionId: string,
  ): void {
    if (!frame.streamId || typeof frame.payload.dataBase64 !== "string") {
      return;
    }
    const socket = this.streams.get(frame.streamId);
    if (!socket) {
      this.sendStreamClose(frame.streamId, 1008, "relay_stream_not_found");
      return;
    }
    const data = Buffer.from(frame.payload.dataBase64, "base64");
    if (data.length > MAX_BODY_BYTES) {
      this.failStream(
        frame.streamId,
        1009,
        "relay_stream_payload_too_large",
        connectionId,
        "stream_payload_too_large",
      );
      return;
    }
    if (socket.readyState === WebSocket.CONNECTING) {
      const queued = this.queuedStreamData.get(frame.streamId) ?? [];
      const queuedBytes = this.queuedStreamBytes.get(frame.streamId) ?? 0;
      if (queuedBytes + data.length > MAX_BUFFERED_BYTES) {
        this.failStream(
          frame.streamId,
          1013,
          "relay_stream_backpressure",
          connectionId,
          "stream_queue_backpressure",
          undefined,
          { bufferedBytes: queuedBytes, bytes: data.length },
        );
        return;
      }
      queued.push({ data, binary: frame.payload.binary === true });
      this.queuedStreamData.set(frame.streamId, queued);
      this.queuedStreamBytes.set(frame.streamId, queuedBytes + data.length);
      return;
    }
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(data, { binary: frame.payload.binary === true });
    }
  }

  private handleStreamClose(frame: GatewayRelayFrame): void {
    if (!frame.streamId) {
      return;
    }
    const socket = this.streams.get(frame.streamId);
    this.streams.delete(frame.streamId);
    this.queuedStreamData.delete(frame.streamId);
    this.queuedStreamBytes.delete(frame.streamId);
    if (socket) {
      closeRelaySocket(
        socket,
        frame.payload.code,
        typeof frame.payload.reason === "string" ? frame.payload.reason : "app_closed",
        "关闭本地转发流",
      );
    }
  }

  private sendStreamClose(streamId: string, code: number, reason: string): void {
    this.send({
      version: GATEWAY_RELAY_PROTOCOL_VERSION,
      type: "stream-close",
      streamId,
      payload: {
        code: normalizeObservedWebSocketCloseCode(code),
        reason: truncateWebSocketCloseReason(reason),
      },
    }, "control");
  }

  private sendHttpError(
    requestId: string,
    statusCode: number,
    code: string,
    message: string,
  ): void {
    const body = Buffer.from(JSON.stringify({ error: code, message }));
    this.send({
      version: GATEWAY_RELAY_PROTOCOL_VERSION,
      type: "http-response",
      requestId,
      payload: {
        statusCode,
        headers: { "content-type": "application/json; charset=utf-8" },
        bodyBase64: body.toString("base64"),
      },
    }, "control");
  }

  private send(
    frame: GatewayRelayFrame,
    priority: "control" | "data" = "control",
  ): RelaySendResult {
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      return { ok: false, reason: "disconnected", bytes: 0, bufferedBytes: 0 };
    }
    const serialized = JSON.stringify(frame);
    const bytes = Buffer.byteLength(serialized, "utf8");
    if (bytes > MAX_FRAME_BYTES) {
      return {
        ok: false,
        reason: "too_large",
        bytes,
        bufferedBytes: socket.bufferedAmount,
      };
    }
    const bufferedLimit = priority === "control"
      ? MAX_BUFFERED_BYTES + CONTROL_FRAME_RESERVE_BYTES
      : MAX_BUFFERED_BYTES;
    if (socket.bufferedAmount + bytes > bufferedLimit) {
      return {
        ok: false,
        reason: "backpressure",
        bytes,
        bufferedBytes: socket.bufferedAmount,
      };
    }
    socket.send(serialized);
    return { ok: true, bytes };
  }

  private handleFrameFailure(
    frame: GatewayRelayFrame,
    connectionId: string,
    error: unknown,
  ): void {
    logGatewayRelayWarning("frame_handling_failed", {
      ...this.frameLogContext(frame, connectionId),
    }, error);
    if (frame.type === "http-request" && frame.requestId) {
      this.sendHttpError(
        frame.requestId,
        502,
        "relay_frame_handling_failed",
        "Gateway 无法处理当前 Relay 请求。",
      );
      return;
    }
    if (frame.streamId) {
      this.failStream(
        frame.streamId,
        1011,
        "relay_stream_failed",
        connectionId,
        "frame_stream_isolated",
        error,
      );
      return;
    }
    const socket = this.socket;
    if (socket) {
      closeRelaySocket(socket, 1011, "relay_control_frame_failed", "隔离 Relay 控制帧异常");
    }
  }

  private failStream(
    streamId: string,
    code: number,
    reason: string,
    connectionId: string,
    event: string,
    error?: unknown,
    metrics: { bufferedBytes?: number; bytes?: number } = {},
  ): void {
    const socket = this.streams.get(streamId);
    this.streams.delete(streamId);
    this.queuedStreamData.delete(streamId);
    this.queuedStreamBytes.delete(streamId);
    if (socket) {
      closeRelaySocket(socket, code, reason, "隔离本地转发流");
    }
    this.sendStreamClose(streamId, code, reason);
    logGatewayRelayWarning(event, {
      gatewayId: this.config.gatewayId,
      connectionId,
      frameType: "stream-data",
      streamId,
      bufferedBytes: metrics.bufferedBytes,
      frameBytes: metrics.bytes,
      reason,
    }, error);
  }

  private frameLogContext(
    frame: GatewayRelayFrame,
    connectionId: string,
  ) {
    const bodyBase64 = typeof frame.payload.bodyBase64 === "string"
      ? frame.payload.bodyBase64
      : "";
    return {
      gatewayId: this.config.gatewayId,
      connectionId,
      frameType: frame.type,
      requestId: frame.requestId,
      streamId: frame.streamId,
      method: typeof frame.payload.method === "string"
        ? frame.payload.method
        : undefined,
      path: redactRelayRequestPath(frame.payload.path),
      requestBytes: bodyBase64 ? Buffer.byteLength(bodyBase64, "base64") : 0,
    };
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) {
      return;
    }
    const delay = this.reconnectDelay(this.reconnectAttempt, this.authenticationFailed);
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      this.connect();
    }, delay);
    this.reconnectTimer.unref?.();
  }

  private closeLoopbackResources(reason: string): void {
    for (const request of this.requests.values()) {
      request.destroy(new Error(reason));
    }
    this.requests.clear();
    for (const stream of this.streams.values()) {
      closeRelaySocket(stream, 1012, reason, "释放本地转发资源");
    }
    this.streams.clear();
    this.queuedStreamData.clear();
    this.queuedStreamBytes.clear();
  }
}

export async function forwardLoopbackHttp(input: {
  frame: GatewayRelayFrame;
  port: number;
  timeoutMs?: number;
  onRequest?: (request: http.ClientRequest) => void;
}): Promise<{ statusCode: number; headers: GatewayRelayHeaders; body: Buffer }> {
  const { frame } = input;
  const method = typeof frame.payload.method === "string"
    ? frame.payload.method.toUpperCase()
    : "";
  const requestPath = normalizeLoopbackPath(frame.payload.path);
  const headers = normalizeHeaders(frame.payload.headers);
  const bodyBase64 = typeof frame.payload.bodyBase64 === "string"
    ? frame.payload.bodyBase64
    : "";
  const body = Buffer.from(bodyBase64, "base64");
  if (!ALLOWED_HTTP_METHODS.has(method) || !requestPath || !headers || body.length > MAX_BODY_BYTES) {
    throw new Error("relay_http_request_invalid");
  }

  return new Promise((resolve, reject) => {
    const request = http.request({
      host: "127.0.0.1",
      port: input.port,
      path: requestPath,
      method,
      headers: {
        ...headers,
        "content-length": String(body.length),
      },
    }, (response) => {
      const declaredLength = Number(response.headers["content-length"] ?? 0);
      if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
        response.resume();
        reject(new Error("relay_http_response_too_large"));
        return;
      }
      const chunks: Buffer[] = [];
      let bytes = 0;
      response.on("data", (chunk) => {
        const buffer = Buffer.from(chunk);
        bytes += buffer.length;
        if (bytes > MAX_BODY_BYTES) {
          response.destroy(new Error("relay_http_response_too_large"));
          return;
        }
        chunks.push(buffer);
      });
      response.on("end", () => resolve({
        statusCode: response.statusCode ?? 502,
        headers: sanitizeHeaders(response.headers),
        body: Buffer.concat(chunks, bytes),
      }));
      response.on("error", reject);
    });
    input.onRequest?.(request);
    request.on("error", reject);
    request.setTimeout(input.timeoutMs ?? LOOPBACK_REQUEST_TIMEOUT_MS, () => {
      request.destroy(new Error("relay_loopback_request_timeout"));
    });
    request.end(body);
  });
}

function normalizeLoopbackPath(
  value: unknown,
  requiredPathnames?: ReadonlySet<string>,
): string | undefined {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || value.length > 16 * 1024) {
    return undefined;
  }
  const parsed = new URL(value, "http://127.0.0.1");
  if (
    parsed.origin !== "http://127.0.0.1"
    || (requiredPathnames && !requiredPathnames.has(parsed.pathname))
  ) {
    return undefined;
  }
  return `${parsed.pathname}${parsed.search}`;
}

function normalizeHeaders(value: unknown): GatewayRelayHeaders | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const result: GatewayRelayHeaders = Object.create(null) as GatewayRelayHeaders;
  for (const [rawKey, rawValue] of Object.entries(value as Record<string, unknown>)) {
    const key = rawKey.toLowerCase();
    if (
      (BLOCKED_HEADERS.has(key) && !RELAY_TRUSTED_REQUEST_HEADERS.has(key))
      || typeof rawValue !== "string"
      || rawValue.length > 16 * 1024
    ) {
      continue;
    }
    result[key] = rawValue;
  }
  return result;
}

function sanitizeHeaders(headers: http.IncomingHttpHeaders): GatewayRelayHeaders {
  const result: GatewayRelayHeaders = Object.create(null) as GatewayRelayHeaders;
  for (const [rawKey, rawValue] of Object.entries(headers)) {
    const key = rawKey.toLowerCase();
    if (BLOCKED_HEADERS.has(key) || rawValue === undefined) {
      continue;
    }
    result[key] = Array.isArray(rawValue) ? rawValue.join(", ") : String(rawValue);
  }
  return result;
}

function rawDataToBuffer(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) {
    return data;
  }
  if (Array.isArray(data)) {
    return Buffer.concat(data);
  }
  return Buffer.from(data);
}

function defaultReconnectDelay(attempt: number, authenticationFailed: boolean): number {
  if (authenticationFailed) {
    return 60_000;
  }
  const base = Math.min(30_000, 1_000 * (2 ** Math.min(attempt, 5)));
  return base + randomInt(0, Math.max(1, Math.floor(base * 0.2)));
}

function isErrorMessage(error: unknown, message: string): boolean {
  return error instanceof Error && error.message === message;
}

function closeRelaySocket(
  socket: WebSocket,
  code: unknown,
  reason: unknown,
  context: string,
): void {
  const result = closeWebSocketSafely(socket, code, reason);
  if (result.codeWasNormalized) {
    console.warn(
      `[gateway-relay] ${context}时收到不可发送的关闭码，已降级: ${String(code)} -> ${result.code}`,
    );
  }
  if (result.closeFailed) {
    console.warn(`[gateway-relay] ${context}时关闭帧发送失败，已终止当前连接`);
  }
}
