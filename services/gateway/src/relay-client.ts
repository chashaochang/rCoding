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
import {
  buildEnvelopeAad,
  decryptAesGcmPayload,
  encryptAesGcmPayload,
  isPlaintextAllowedOverRelay,
  RELAY_E2EE_HANDSHAKE_PATH,
  RELAY_E2EE_RPC_PATH,
  RELAY_E2EE_WS_PATH,
  RelayE2eeError,
  RelayE2eeSessionManager,
  type RelayE2eeIdentityKeyPair,
  type RelayE2eeSessionKeys,
} from "./relay-e2ee.js";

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
interface E2eeStreamState {
  sessionId: string;
  gatewayId: string;
  streamNonce: string;
  keys: RelayE2eeSessionKeys;
  outerTrustedHeaders: GatewayRelayHeaders;
  inSeq: number;
  outSeq: number;
  opened: boolean;
  loopbackSocket?: WebSocket;
  queuedData: QueuedStreamData[];
  queuedBytes: number;
}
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
  e2eeIdentity?: RelayE2eeIdentityKeyPair;
  requireE2ee?: boolean;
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
  private readonly e2eeStreams = new Map<string, E2eeStreamState>();
  private readonly e2eeManager: RelayE2eeSessionManager | undefined;
  private readonly requireE2ee: boolean;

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
  ) {
    this.e2eeManager = config.e2eeIdentity
      ? new RelayE2eeSessionManager({
          gatewayId: config.gatewayId,
          identity: config.e2eeIdentity,
        })
      : undefined;
    // 一旦配置了 E2EE 身份密钥，默认强制开启防降级保护，拒绝经 Relay 的明文业务流量。
    this.requireE2ee = config.requireE2ee ?? Boolean(this.e2eeManager);
  }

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
    for (const e2eeStream of this.e2eeStreams.values()) {
      if (e2eeStream.loopbackSocket) {
        closeRelaySocket(
          e2eeStream.loopbackSocket,
          1001,
          "gateway_relay_stopped",
          "停止本地加密转发",
        );
      }
    }
    this.e2eeStreams.clear();
    this.e2eeManager?.clear();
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

    const outerPath = normalizeLoopbackPath(frame.payload.path);
    const outerPathname = outerPath
      ? new URL(outerPath, "http://127.0.0.1").pathname
      : undefined;
    if (outerPathname === RELAY_E2EE_HANDSHAKE_PATH) {
      this.handleE2eeHandshakeRequest(frame);
      return;
    }
    if (outerPathname === RELAY_E2EE_RPC_PATH) {
      await this.handleE2eeRpcRequest(frame, connectionId);
      return;
    }
    if (this.requireE2ee && (!outerPathname || !isPlaintextAllowedOverRelay(outerPathname))) {
      this.sendHttpError(
        frame.requestId,
        426,
        "relay_e2ee_required",
        "当前远程连接已启用端到端加密，请升级客户端后重试。",
      );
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

  private handleE2eeHandshakeRequest(frame: GatewayRelayFrame): void {
    const requestId = frame.requestId!;
    if (!this.e2eeManager) {
      this.sendHttpError(
        requestId,
        503,
        "relay_e2ee_unavailable",
        "当前 Gateway 未启用端到端加密身份。",
      );
      return;
    }
    const method = typeof frame.payload.method === "string"
      ? frame.payload.method.toUpperCase()
      : "";
    if (method !== "POST") {
      this.sendHttpError(requestId, 405, "method_not_allowed", "握手接口仅支持 POST 请求。");
      return;
    }
    const decoded = decodeJsonRequestBody(frame.payload.bodyBase64);
    if (!decoded.ok) {
      this.sendHttpError(requestId, decoded.statusCode, decoded.code, decoded.message);
      return;
    }
    try {
      const handshakeResponse = this.e2eeManager.handleHandshake(decoded.value);
      this.sendJsonHttpResponse(requestId, 200, handshakeResponse);
    } catch (error) {
      if (error instanceof RelayE2eeError) {
        this.sendHttpError(requestId, error.statusCode, error.code, error.message);
        return;
      }
      this.sendHttpError(requestId, 400, "e2ee_handshake_failed", "端到端加密握手失败。");
    }
  }

  private async handleE2eeRpcRequest(
    frame: GatewayRelayFrame,
    connectionId: string,
  ): Promise<void> {
    const requestId = frame.requestId!;
    if (!this.e2eeManager) {
      this.sendHttpError(
        requestId,
        503,
        "relay_e2ee_unavailable",
        "当前 Gateway 未启用端到端加密身份。",
      );
      return;
    }
    const method = typeof frame.payload.method === "string"
      ? frame.payload.method.toUpperCase()
      : "";
    if (method !== "POST") {
      this.sendHttpError(requestId, 405, "method_not_allowed", "加密通道仅支持 POST 请求。");
      return;
    }
    const decoded = decodeJsonRequestBody(frame.payload.bodyBase64);
    if (!decoded.ok) {
      this.sendHttpError(requestId, decoded.statusCode, decoded.code, decoded.message);
      return;
    }

    let decryptedSession;
    let innerRequest: {
      method: string;
      path: string;
      headers: GatewayRelayHeaders;
      bodyBase64: string;
    };
    try {
      const { session, plaintext } = this.e2eeManager.decryptRpcRequest(decoded.value);
      decryptedSession = session;
      const parsedInner = parseE2eeInnerHttpRequest(
        plaintext,
        extractRelayTrustedHeaders(frame.payload.headers),
      );
      if (!parsedInner) {
        this.sendHttpError(requestId, 400, "e2ee_inner_request_invalid", "加密业务请求格式无效。");
        return;
      }
      innerRequest = parsedInner;
    } catch (error) {
      if (error instanceof RelayE2eeError) {
        this.sendHttpError(requestId, error.statusCode, error.code, error.message);
        return;
      }
      this.sendHttpError(requestId, 400, "e2ee_decrypt_failed", "密文解密失败。");
      return;
    }

    try {
      const syntheticFrame: GatewayRelayFrame = {
        version: GATEWAY_RELAY_PROTOCOL_VERSION,
        type: "http-request",
        requestId,
        payload: {
          method: innerRequest.method,
          path: innerRequest.path,
          headers: innerRequest.headers,
          bodyBase64: innerRequest.bodyBase64,
        },
      };
      const response = await forwardLoopbackHttp({
        frame: syntheticFrame,
        port: this.config.gatewayPort,
        timeoutMs: LOOPBACK_REQUEST_TIMEOUT_MS,
        onRequest: (request) => this.requests.set(requestId, request),
      });
      const innerResponsePlaintext = Buffer.from(
        JSON.stringify({
          statusCode: response.statusCode,
          headers: response.headers,
          bodyBase64: response.body.toString("base64"),
        }),
        "utf8",
      );
      const encryptedEnvelope = this.e2eeManager.encryptRpcResponse(
        decryptedSession,
        innerResponsePlaintext,
      );
      const encodedEnvelope = Buffer.from(JSON.stringify(encryptedEnvelope), "utf8");
      const sendResult = this.send({
        version: GATEWAY_RELAY_PROTOCOL_VERSION,
        type: "http-response",
        requestId,
        payload: {
          statusCode: 200,
          headers: {
            "content-type": "application/json; charset=utf-8",
            "cache-control": "no-store",
          },
          bodyBase64: encodedEnvelope.toString("base64"),
        },
      }, "data");
      if (!sendResult.ok) {
        const responseTooLarge = sendResult.reason === "too_large";
        this.sendHttpError(
          requestId,
          responseTooLarge ? 413 : 503,
          responseTooLarge ? "relay_response_too_large" : "relay_control_backpressure",
          responseTooLarge
            ? "Gateway 加密响应超过 Relay 传输限制。"
            : "Gateway Relay 控制通道繁忙，请稍后重试。",
        );
        logGatewayRelayWarning("http_response_isolated", {
          ...this.frameLogContext(frame, connectionId),
          responseBytes: encodedEnvelope.length,
          bufferedBytes: sendResult.bufferedBytes,
          frameBytes: sendResult.bytes,
          reason: sendResult.reason,
        });
      }
    } catch (error) {
      const responseTooLarge = isErrorMessage(error, "relay_http_response_too_large");
      this.sendHttpError(
        requestId,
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
      this.requests.delete(requestId);
    }
  }

  private handleStreamOpen(
    frame: GatewayRelayFrame,
    connectionId: string,
  ): void {
    if (!frame.streamId) {
      return;
    }
    if (this.streams.has(frame.streamId) || this.e2eeStreams.has(frame.streamId)) {
      if (this.socket) {
        closeRelaySocket(this.socket, 1008, "relay_stream_id_duplicate", "拒绝重复流 ID");
      }
      return;
    }
    if (this.streams.size + this.e2eeStreams.size >= MAX_ACTIVE_STREAMS) {
      this.sendStreamClose(frame.streamId, 1013, "relay_gateway_busy");
      return;
    }
    const rawPath = normalizeLoopbackPath(frame.payload.path);
    const parsedOuter = rawPath ? new URL(rawPath, "http://127.0.0.1") : undefined;
    if (parsedOuter?.pathname === RELAY_E2EE_WS_PATH) {
      this.handleE2eeStreamOpen(frame, parsedOuter);
      return;
    }
    if (this.requireE2ee) {
      this.sendStreamClose(frame.streamId, 4426, "relay_e2ee_required");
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

  private handleE2eeStreamOpen(frame: GatewayRelayFrame, parsedOuter: URL): void {
    const streamId = frame.streamId!;
    if (!this.e2eeManager) {
      this.sendStreamClose(streamId, 1011, "relay_e2ee_unavailable");
      return;
    }
    const sessionId = parsedOuter.searchParams.get("sessionId") ?? "";
    const streamNonce = parsedOuter.searchParams.get("streamNonce") ?? "";
    try {
      const opened = this.e2eeManager.openWsStream(sessionId, streamNonce);
      this.e2eeStreams.set(streamId, {
        sessionId: opened.session.sessionId,
        gatewayId: opened.session.gatewayId,
        streamNonce: opened.streamNonce,
        keys: opened.keys,
        outerTrustedHeaders: extractRelayTrustedHeaders(frame.payload.headers),
        inSeq: 0,
        outSeq: 0,
        opened: false,
        queuedData: [],
        queuedBytes: 0,
      });
    } catch (error) {
      const isExpired = error instanceof RelayE2eeError && error.code === "e2ee_session_expired";
      this.sendStreamClose(
        streamId,
        isExpired ? 4401 : 1008,
        error instanceof RelayE2eeError ? error.code : "e2ee_stream_invalid",
      );
    }
  }

  private handleStreamData(
    frame: GatewayRelayFrame,
    connectionId: string,
  ): void {
    if (!frame.streamId || typeof frame.payload.dataBase64 !== "string") {
      return;
    }
    const e2eeStream = this.e2eeStreams.get(frame.streamId);
    if (e2eeStream) {
      this.handleE2eeStreamData(frame, e2eeStream, connectionId);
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

  private handleE2eeStreamData(
    frame: GatewayRelayFrame,
    state: E2eeStreamState,
    connectionId: string,
  ): void {
    const streamId = frame.streamId!;
    const raw = Buffer.from(frame.payload.dataBase64 as string, "base64");
    if (raw.length > MAX_BODY_BYTES) {
      this.failStream(
        streamId,
        1009,
        "relay_stream_payload_too_large",
        connectionId,
        "e2ee_stream_payload_too_large",
      );
      return;
    }
    let outer: { seq: number; ciphertextBase64: string };
    try {
      const parsed = JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
      if (
        !parsed
        || typeof parsed !== "object"
        || Array.isArray(parsed)
        || typeof parsed.seq !== "number"
        || !Number.isSafeInteger(parsed.seq)
        || typeof parsed.ciphertextBase64 !== "string"
        || !parsed.ciphertextBase64
      ) {
        throw new Error("e2ee_ws_frame_invalid");
      }
      outer = { seq: parsed.seq, ciphertextBase64: parsed.ciphertextBase64 };
    } catch {
      this.failStream(streamId, 1008, "e2ee_ws_frame_invalid", connectionId, "e2ee_ws_frame_invalid");
      return;
    }
    // WebSocket 流严格有序，要求 seq 精确单调递增以杜绝重放与乱序注入。
    if (outer.seq !== state.inSeq + 1) {
      this.failStream(streamId, 1008, "e2ee_replay_detected", connectionId, "e2ee_ws_replay");
      return;
    }
    let message: Record<string, unknown>;
    try {
      const aad = buildEnvelopeAad({
        kind: "ws-c2g",
        gatewayId: state.gatewayId,
        sessionId: state.sessionId,
        streamNonce: state.streamNonce,
        seq: outer.seq,
      });
      const plaintext = decryptAesGcmPayload({
        key: state.keys.c2gKey,
        ivSalt: state.keys.c2gIvSalt,
        seq: outer.seq,
        aad,
        ciphertextWithTag: Buffer.from(outer.ciphertextBase64, "base64"),
      });
      state.inSeq = outer.seq;
      const decoded = JSON.parse(plaintext.toString("utf8"));
      if (!decoded || typeof decoded !== "object" || Array.isArray(decoded)) {
        throw new Error("e2ee_ws_payload_invalid");
      }
      message = decoded as Record<string, unknown>;
    } catch {
      this.failStream(streamId, 1008, "e2ee_decrypt_failed", connectionId, "e2ee_ws_decrypt_failed");
      return;
    }

    if (!state.opened) {
      if (message.type !== "open") {
        this.failStream(streamId, 1008, "e2ee_ws_open_expected", connectionId, "e2ee_ws_open_expected");
        return;
      }
      const innerPath = normalizeLoopbackPath(message.path, LOOPBACK_WEBSOCKET_PATHS);
      const innerHeaders = mergeInnerAndTrustedHeaders(
        message.headers,
        state.outerTrustedHeaders,
      );
      if (!innerPath || !innerHeaders) {
        this.failStream(streamId, 1008, "relay_stream_open_invalid", connectionId, "e2ee_ws_open_invalid");
        return;
      }
      let loopbackSocket: WebSocket;
      try {
        loopbackSocket = this.loopbackConnector(
          `ws://127.0.0.1:${this.config.gatewayPort}${innerPath}`,
          innerHeaders,
        );
      } catch (error) {
        this.failStream(streamId, 1011, "relay_loopback_stream_failed", connectionId, "e2ee_ws_loopback_failed", error);
        return;
      }
      state.opened = true;
      state.loopbackSocket = loopbackSocket;
      loopbackSocket.on("open", () => {
        if (this.e2eeStreams.get(streamId) !== state) {
          return;
        }
        if (!this.sendEncryptedWsFrame(streamId, state, { type: "ready" }, connectionId)) {
          return;
        }
        const queued = state.queuedData.splice(0);
        state.queuedBytes = 0;
        for (const item of queued) {
          try {
            loopbackSocket.send(item.data, { binary: item.binary });
          } catch (error) {
            this.failStream(streamId, 1011, "relay_loopback_stream_failed", connectionId, "e2ee_stream_queue_flush_failed", error);
            break;
          }
        }
      });
      loopbackSocket.on("message", (data, isBinary) => {
        if (this.e2eeStreams.get(streamId) !== state) {
          return;
        }
        const buffer = rawDataToBuffer(data);
        if (buffer.length > MAX_BODY_BYTES) {
          this.failStream(streamId, 1009, "relay_stream_payload_too_large", connectionId, "e2ee_stream_payload_too_large");
          return;
        }
        this.sendEncryptedWsFrame(
          streamId,
          state,
          {
            type: "data",
            binary: isBinary,
            dataBase64: buffer.toString("base64"),
          },
          connectionId,
        );
      });
      loopbackSocket.on("close", (code, reason) => {
        if (this.e2eeStreams.get(streamId) !== state) {
          return;
        }
        this.e2eeStreams.delete(streamId);
        // 先经密文下发真实业务关闭码与原因，再由外层发通用关闭帧，避免向 Relay 泄漏业务状态。
        this.sendEncryptedWsFrame(
          streamId,
          state,
          {
            type: "close",
            code: normalizeObservedWebSocketCloseCode(code),
            reason: truncateWebSocketCloseReason(reason.toString() || "gateway_stream_closed"),
          },
          connectionId,
          true,
        );
        this.sendStreamClose(streamId, 1000, "e2ee_stream_closed");
      });
      loopbackSocket.on("error", (error) => {
        logGatewayRelayWarning("loopback_stream_error", {
          ...this.frameLogContext(frame, connectionId),
          path: redactRelayRequestPath(innerPath),
        }, error);
      });
      return;
    }

    if (message.type === "close") {
      this.e2eeStreams.delete(streamId);
      if (state.loopbackSocket) {
        closeRelaySocket(
          state.loopbackSocket,
          message.code,
          typeof message.reason === "string" ? message.reason : "app_closed",
          "关闭本地加密转发流",
        );
      }
      this.sendStreamClose(streamId, 1000, "e2ee_stream_closed");
      return;
    }
    if (message.type !== "data" || typeof message.dataBase64 !== "string") {
      this.failStream(streamId, 1008, "e2ee_ws_payload_invalid", connectionId, "e2ee_ws_payload_invalid");
      return;
    }
    const payloadData = Buffer.from(message.dataBase64, "base64");
    if (payloadData.length > MAX_BODY_BYTES) {
      this.failStream(streamId, 1009, "relay_stream_payload_too_large", connectionId, "e2ee_stream_payload_too_large");
      return;
    }
    const socket = state.loopbackSocket;
    if (!socket) {
      return;
    }
    if (socket.readyState === WebSocket.CONNECTING) {
      if (state.queuedBytes + payloadData.length > MAX_BUFFERED_BYTES) {
        this.failStream(streamId, 1013, "relay_stream_backpressure", connectionId, "e2ee_stream_queue_backpressure");
        return;
      }
      state.queuedData.push({ data: payloadData, binary: message.binary === true });
      state.queuedBytes += payloadData.length;
      return;
    }
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(payloadData, { binary: message.binary === true });
    }
  }

  private sendEncryptedWsFrame(
    streamId: string,
    state: E2eeStreamState,
    payload: Record<string, unknown>,
    connectionId: string,
    bestEffort = false,
  ): boolean {
    state.outSeq += 1;
    const seq = state.outSeq;
    const aad = buildEnvelopeAad({
      kind: "ws-g2c",
      gatewayId: state.gatewayId,
      sessionId: state.sessionId,
      streamNonce: state.streamNonce,
      seq,
    });
    const ciphertextWithTag = encryptAesGcmPayload({
      key: state.keys.g2cKey,
      ivSalt: state.keys.g2cIvSalt,
      seq,
      aad,
      plaintext: Buffer.from(JSON.stringify(payload), "utf8"),
    });
    const envelopeBuffer = Buffer.from(
      JSON.stringify({
        seq,
        ciphertextBase64: ciphertextWithTag.toString("base64"),
      }),
      "utf8",
    );
    const sendResult = this.send({
      version: GATEWAY_RELAY_PROTOCOL_VERSION,
      type: "stream-data",
      streamId,
      payload: {
        binary: false,
        dataBase64: envelopeBuffer.toString("base64"),
      },
    }, bestEffort ? "control" : "data");
    if (!sendResult.ok && !bestEffort) {
      this.failStream(
        streamId,
        sendResult.reason === "too_large" ? 1009 : 1013,
        sendResult.reason === "too_large"
          ? "relay_stream_payload_too_large"
          : "relay_control_backpressure",
        connectionId,
        "e2ee_stream_send_isolated",
        undefined,
        sendResult,
      );
      return false;
    }
    return sendResult.ok;
  }

  private handleStreamClose(frame: GatewayRelayFrame): void {
    if (!frame.streamId) {
      return;
    }
    const e2eeStream = this.e2eeStreams.get(frame.streamId);
    if (e2eeStream) {
      this.e2eeStreams.delete(frame.streamId);
      if (e2eeStream.loopbackSocket) {
        closeRelaySocket(
          e2eeStream.loopbackSocket,
          frame.payload.code,
          typeof frame.payload.reason === "string" ? frame.payload.reason : "app_closed",
          "关闭本地加密转发流",
        );
      }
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

  private sendJsonHttpResponse(
    requestId: string,
    statusCode: number,
    payload: unknown,
  ): void {
    const body = Buffer.from(JSON.stringify(payload), "utf8");
    this.send({
      version: GATEWAY_RELAY_PROTOCOL_VERSION,
      type: "http-response",
      requestId,
      payload: {
        statusCode,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
        },
        bodyBase64: body.toString("base64"),
      },
    }, "control");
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
    const e2eeStream = this.e2eeStreams.get(streamId);
    if (e2eeStream) {
      this.e2eeStreams.delete(streamId);
      if (e2eeStream.loopbackSocket) {
        closeRelaySocket(e2eeStream.loopbackSocket, code, reason, "隔离本地加密转发流");
      }
    }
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
    for (const e2eeStream of this.e2eeStreams.values()) {
      if (e2eeStream.loopbackSocket) {
        closeRelaySocket(e2eeStream.loopbackSocket, 1012, reason, "释放本地加密转发资源");
      }
    }
    this.e2eeStreams.clear();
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

function decodeJsonRequestBody(
  bodyBase64: unknown,
): { ok: true; value: unknown } | { ok: false; statusCode: number; code: string; message: string } {
  if (typeof bodyBase64 !== "string" || !bodyBase64) {
    return { ok: false, statusCode: 400, code: "e2ee_body_required", message: "缺少加密请求体。" };
  }
  const buffer = Buffer.from(bodyBase64, "base64");
  if (buffer.length > MAX_BODY_BYTES) {
    return {
      ok: false,
      statusCode: 413,
      code: "relay_request_too_large",
      message: "加密请求体超过传输上限。",
    };
  }
  try {
    return { ok: true, value: JSON.parse(buffer.toString("utf8")) };
  } catch {
    return { ok: false, statusCode: 400, code: "e2ee_body_invalid", message: "加密请求体不是有效 JSON。" };
  }
}

function extractRelayTrustedHeaders(value: unknown): GatewayRelayHeaders {
  const result: GatewayRelayHeaders = Object.create(null) as GatewayRelayHeaders;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return result;
  }
  for (const [rawKey, rawValue] of Object.entries(value as Record<string, unknown>)) {
    const key = rawKey.toLowerCase();
    if (
      RELAY_TRUSTED_REQUEST_HEADERS.has(key)
      && typeof rawValue === "string"
      && rawValue.length <= 16 * 1024
    ) {
      result[key] = rawValue;
    }
  }
  return result;
}

function mergeInnerAndTrustedHeaders(
  innerValue: unknown,
  outerTrustedHeaders: GatewayRelayHeaders,
): GatewayRelayHeaders | undefined {
  const result: GatewayRelayHeaders = Object.create(null) as GatewayRelayHeaders;
  if (innerValue !== undefined) {
    if (!innerValue || typeof innerValue !== "object" || Array.isArray(innerValue)) {
      return undefined;
    }
    for (const [rawKey, rawValue] of Object.entries(innerValue as Record<string, unknown>)) {
      const key = rawKey.toLowerCase();
      // 密文内部禁止覆盖所有 hop-by-hop 头及转发头，统一以后者外层可信值为准。
      if (
        BLOCKED_HEADERS.has(key)
        || typeof rawValue !== "string"
        || rawValue.length > 16 * 1024
      ) {
        continue;
      }
      result[key] = rawValue;
    }
  }
  for (const [key, value] of Object.entries(outerTrustedHeaders)) {
    result[key] = value;
  }
  return result;
}

function parseE2eeInnerHttpRequest(
  plaintext: Buffer,
  outerTrustedHeaders: GatewayRelayHeaders,
): {
  method: string;
  path: string;
  headers: GatewayRelayHeaders;
  bodyBase64: string;
} | undefined {
  let decoded: unknown;
  try {
    decoded = JSON.parse(plaintext.toString("utf8"));
  } catch {
    return undefined;
  }
  if (!decoded || typeof decoded !== "object" || Array.isArray(decoded)) {
    return undefined;
  }
  const record = decoded as Record<string, unknown>;
  const method = typeof record.method === "string"
    ? record.method.toUpperCase()
    : "";
  const requestPath = normalizeLoopbackPath(record.path);
  const headers = mergeInnerAndTrustedHeaders(record.headers, outerTrustedHeaders);
  const bodyBase64 = typeof record.bodyBase64 === "string"
    ? record.bodyBase64
    : "";
  if (
    !ALLOWED_HTTP_METHODS.has(method)
    || !requestPath
    || !headers
    || Buffer.byteLength(bodyBase64, "base64") > MAX_BODY_BYTES
  ) {
    return undefined;
  }
  return { method, path: requestPath, headers, bodyBase64 };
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
