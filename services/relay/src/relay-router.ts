import { randomUUID } from "node:crypto";
import type { WebSocket } from "ws";
import {
  httpQualityDelta,
  type RelayAnalyticsStore,
  type RelayQualityDelta,
} from "./analytics-store.js";
import type { RelayConfig } from "./config.js";
import type { GatewayConnectionRegistry } from "./connection-registry.js";
import type {
  RelayFrame,
  RelayHeaders,
  RelayHttpRequestFrame,
  RelayHttpResponseFrame,
  RelayStreamCloseFrame,
  RelayStreamDataFrame,
} from "./protocol.js";
import { RELAY_PROTOCOL_VERSION } from "./protocol.js";
import type { RelayRegistryStore } from "./registry-store.js";
import {
  normalizeObservedWebSocketCloseCode,
  truncateWebSocketCloseReason,
} from "./websocket-close.js";
import {
  logRelayWarning,
  redactRelayPath,
} from "./relay-observability.js";

const CONTROL_FRAME_RESERVE_BYTES = 64 * 1024;

export interface RelayHttpRequestInput {
  method: string;
  path: string;
  headers: RelayHeaders;
  body: Buffer;
}

export interface RelayHttpResponseOutput {
  statusCode: number;
  headers: RelayHeaders;
  body: Buffer;
}

interface PendingHttpRequest {
  gatewayId: string;
  startedAt: number;
  resolve: (response: RelayHttpResponseOutput) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

export interface RelayStreamCallbacks {
  onData: (data: Buffer, binary: boolean) => void;
  onClose: (code: number, reason: string) => void;
}

interface RelayStreamRecord extends RelayStreamCallbacks {
  gatewayId: string;
  openedAt: number;
}

export class RelayRouteError extends Error {
  constructor(
    public readonly code: string,
    public readonly details: {
      frameBytes?: number;
      bufferedBytes?: number;
    } = {},
  ) {
    super(code);
  }
}

export class RelayRouter {
  private readonly pendingRequests = new Map<string, PendingHttpRequest>();
  private readonly streams = new Map<string, RelayStreamRecord>();

  constructor(
    private readonly config: RelayConfig,
    private readonly registry: GatewayConnectionRegistry,
    private readonly store: RelayRegistryStore,
    private readonly analytics?: Pick<
      RelayAnalyticsStore,
      "recordTraffic" | "recordAppWebSocketOpened" | "recordQuality"
    >,
  ) {}

  async forwardHttp(
    gatewayId: string,
    input: RelayHttpRequestInput,
  ): Promise<RelayHttpResponseOutput> {
    const connection = this.requireConnectionCounted(gatewayId);
    if (this.pendingRequests.size >= this.config.maxInFlightRequests) {
      throw new RelayRouteError("relay_gateway_busy");
    }
    if (connection.inFlightRequests >= this.config.maxInFlightRequestsPerGateway) {
      throw new RelayRouteError("relay_gateway_busy");
    }

    const requestId = randomUUID();
    const frame: RelayHttpRequestFrame = {
      version: RELAY_PROTOCOL_VERSION,
      type: "http-request",
      requestId,
      payload: {
        method: input.method,
        path: input.path,
        headers: input.headers,
        bodyBase64: input.body.toString("base64"),
      },
    };

    connection.inFlightRequests += 1;
    this.recordTraffic(gatewayId, {
      requestCount: 1,
      bytesFromApp: input.body.length,
    });

    return new Promise<RelayHttpResponseOutput>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pendingRequests.delete(requestId)) {
          return;
        }
        connection.inFlightRequests = Math.max(0, connection.inFlightRequests - 1);
        this.recordTraffic(gatewayId, { errorCount: 1 }, { timeoutCount: 1 });
        this.trySend(connection.socket, {
          version: RELAY_PROTOCOL_VERSION,
          type: "cancel-request",
          requestId,
          payload: { reason: "relay_request_timeout" },
        }, "control");
        reject(new RelayRouteError("relay_request_timeout"));
      }, this.config.requestTimeoutMs);
      timer.unref?.();
      this.pendingRequests.set(requestId, {
        gatewayId,
        startedAt: Date.now(),
        resolve,
        reject,
        timer,
      });
      try {
        this.send(connection.socket, frame, "data");
      } catch (error) {
        clearTimeout(timer);
        this.pendingRequests.delete(requestId);
        connection.inFlightRequests = Math.max(0, connection.inFlightRequests - 1);
        this.recordTraffic(gatewayId, { errorCount: 1 });
        logRelayWarning("http_request_send_failed", {
          gatewayId,
          connectionId: connection.connectionId,
          frameType: frame.type,
          requestId,
          method: input.method,
          path: redactRelayPath(input.path),
          requestBytes: input.body.length,
          ...relayErrorMetrics(error),
        }, error);
        reject(error);
      }
    });
  }

  openStream(
    gatewayId: string,
    path: string,
    headers: RelayHeaders,
    callbacks: RelayStreamCallbacks,
  ): string {
    const connection = this.requireConnectionCounted(gatewayId);
    if (
      this.streams.size >= this.config.maxAppWebSockets
      || connection.appWebSockets >= this.config.maxAppWebSocketsPerGateway
    ) {
      throw new RelayRouteError("relay_gateway_busy");
    }
    const streamId = randomUUID();
    this.streams.set(streamId, { gatewayId, openedAt: Date.now(), ...callbacks });
    connection.appWebSockets += 1;
    try {
      this.send(connection.socket, {
        version: RELAY_PROTOCOL_VERSION,
        type: "stream-open",
        streamId,
        payload: { path, headers },
      }, "control");
      this.store.recordTraffic(gatewayId, { websocketCount: 1 });
      this.analytics?.recordAppWebSocketOpened(
        gatewayId,
        this.registry.size,
        this.streams.size,
      );
    } catch (error) {
      this.streams.delete(streamId);
      connection.appWebSockets = Math.max(0, connection.appWebSockets - 1);
      logRelayWarning("stream_open_send_failed", {
        gatewayId,
        connectionId: connection.connectionId,
        frameType: "stream-open",
        streamId,
        path: redactRelayPath(path),
        ...relayErrorMetrics(error),
      }, error);
      throw error;
    }
    return streamId;
  }

  sendStreamData(streamId: string, data: Buffer, binary: boolean): void {
    const stream = this.streams.get(streamId);
    if (!stream) {
      return;
    }
    const connection = this.requireConnection(stream.gatewayId);
    try {
      this.send(connection.socket, {
        version: RELAY_PROTOCOL_VERSION,
        type: "stream-data",
        streamId,
        payload: { binary, dataBase64: data.toString("base64") },
      }, "data");
      this.recordTraffic(stream.gatewayId, { bytesFromApp: data.length });
    } catch (error) {
      const reason = error instanceof RelayRouteError
        ? error.code
        : "relay_stream_send_failed";
      logRelayWarning("stream_send_isolated", {
        gatewayId: stream.gatewayId,
        connectionId: connection.connectionId,
        frameType: "stream-data",
        streamId,
        requestBytes: data.length,
        reason,
        ...relayErrorMetrics(error),
      }, error);
      this.isolateStream(streamId, 1013, reason, true, connection.connectionId);
    }
  }

  closeStream(streamId: string, code = 1000, reason = "app_closed"): void {
    const stream = this.streams.get(streamId);
    if (!stream) {
      return;
    }
    this.streams.delete(streamId);
    this.recordStreamClosed(stream);
    const connection = this.registry.get(stream.gatewayId);
    if (connection) {
      connection.appWebSockets = Math.max(0, connection.appWebSockets - 1);
      this.trySend(connection.socket, {
        version: RELAY_PROTOCOL_VERSION,
        type: "stream-close",
        streamId,
        payload: {
          code: normalizeObservedWebSocketCloseCode(code),
          reason: truncateWebSocketCloseReason(reason),
        },
      }, "control");
    }
  }

  handleGatewayFrame(
    gatewayId: string,
    frame: RelayFrame,
    connectionId = this.registry.get(gatewayId)?.connectionId,
  ): void {
    this.registry.touch(gatewayId);
    if (frame.type === "pong") {
      return;
    }
    if (frame.type === "http-response") {
      this.resolveHttpResponse(gatewayId, frame);
      return;
    }
    if (frame.type === "stream-data") {
      this.deliverStreamData(gatewayId, frame, connectionId);
      return;
    }
    if (frame.type === "stream-close") {
      this.deliverStreamClose(gatewayId, frame, connectionId);
    }
  }

  handleGatewayDisconnected(gatewayId: string): void {
    const connection = this.registry.get(gatewayId);
    for (const [requestId, pending] of this.pendingRequests.entries()) {
      if (pending.gatewayId !== gatewayId) {
        continue;
      }
      clearTimeout(pending.timer);
      this.pendingRequests.delete(requestId);
      pending.reject(new RelayRouteError("relay_gateway_offline"));
    }
    for (const [streamId, stream] of this.streams.entries()) {
      if (stream.gatewayId !== gatewayId) {
        continue;
      }
      this.streams.delete(streamId);
      this.recordStreamClosed(stream);
      try {
        stream.onClose(1012, "relay_gateway_offline");
      } catch (error) {
        logRelayWarning("stream_disconnect_callback_failed", {
          gatewayId,
          connectionId: connection?.connectionId,
          frameType: "stream-close",
          streamId,
          reason: "relay_gateway_offline",
        }, error);
      }
    }
    if (connection) {
      connection.inFlightRequests = 0;
      connection.appWebSockets = 0;
    }
  }

  get pendingRequestCount(): number {
    return this.pendingRequests.size;
  }

  get streamCount(): number {
    return this.streams.size;
  }

  private requireConnection(gatewayId: string) {
    const gateway = this.store.get(gatewayId);
    if (!gateway) {
      throw new RelayRouteError("relay_gateway_not_found");
    }
    if (gateway.disabled) {
      throw new RelayRouteError("relay_gateway_disabled");
    }
    const connection = this.registry.get(gatewayId);
    if (!connection) {
      throw new RelayRouteError("relay_gateway_offline");
    }
    return connection;
  }

  private resolveHttpResponse(
    gatewayId: string,
    frame: RelayHttpResponseFrame,
  ): void {
    const pending = this.pendingRequests.get(frame.requestId);
    if (!pending || pending.gatewayId !== gatewayId) {
      return;
    }
    this.pendingRequests.delete(frame.requestId);
    clearTimeout(pending.timer);
    const connection = this.registry.get(gatewayId);
    if (connection) {
      connection.inFlightRequests = Math.max(0, connection.inFlightRequests - 1);
    }
    const body = Buffer.from(frame.payload.bodyBase64, "base64");
    this.recordTraffic(
      gatewayId,
      { bytesToApp: body.length, ...(frame.payload.statusCode >= 500 ? { errorCount: 1 } : {}) },
      httpQualityDelta(frame.payload.statusCode, Date.now() - pending.startedAt),
    );
    pending.resolve({
      statusCode: frame.payload.statusCode,
      headers: frame.payload.headers,
      body,
    });
  }

  private deliverStreamData(
    gatewayId: string,
    frame: RelayStreamDataFrame,
    connectionId?: string,
  ): void {
    const stream = this.streams.get(frame.streamId);
    if (!stream || stream.gatewayId !== gatewayId) {
      return;
    }
    const data = Buffer.from(frame.payload.dataBase64, "base64");
    this.recordTraffic(gatewayId, { bytesToApp: data.length });
    try {
      stream.onData(data, frame.payload.binary);
    } catch (error) {
      logRelayWarning("stream_callback_isolated", {
        gatewayId,
        connectionId,
        frameType: frame.type,
        streamId: frame.streamId,
        responseBytes: data.length,
        reason: "relay_stream_callback_failed",
      }, error);
      this.isolateStream(
        frame.streamId,
        1011,
        "relay_stream_callback_failed",
        true,
        connectionId,
      );
    }
  }

  private deliverStreamClose(
    gatewayId: string,
    frame: RelayStreamCloseFrame,
    connectionId?: string,
  ): void {
    const stream = this.streams.get(frame.streamId);
    if (!stream || stream.gatewayId !== gatewayId) {
      return;
    }
    this.streams.delete(frame.streamId);
    this.recordStreamClosed(stream);
    const connection = this.registry.get(gatewayId);
    if (connection) {
      connection.appWebSockets = Math.max(0, connection.appWebSockets - 1);
    }
    try {
      stream.onClose(frame.payload.code ?? 1000, frame.payload.reason ?? "gateway_closed");
    } catch (error) {
      logRelayWarning("stream_close_callback_failed", {
        gatewayId,
        connectionId,
        frameType: frame.type,
        streamId: frame.streamId,
        reason: frame.payload.reason ?? "gateway_closed",
      }, error);
    }
  }

  private trySend(
    socket: WebSocket,
    frame: RelayFrame,
    priority: "control" | "data",
  ): boolean {
    try {
      this.send(socket, frame, priority);
      return true;
    } catch {
      return false;
    }
  }

  private isolateStream(
    streamId: string,
    code: number,
    reason: string,
    notifyGateway: boolean,
    connectionId?: string,
  ): void {
    const stream = this.streams.get(streamId);
    if (!stream) {
      return;
    }
    this.streams.delete(streamId);
    this.recordStreamClosed(stream);
    const connection = this.registry.get(stream.gatewayId);
    if (connection) {
      connection.appWebSockets = Math.max(0, connection.appWebSockets - 1);
      if (notifyGateway) {
        this.trySend(connection.socket, {
          version: RELAY_PROTOCOL_VERSION,
          type: "stream-close",
          streamId,
          payload: {
            code: normalizeObservedWebSocketCloseCode(code),
            reason: truncateWebSocketCloseReason(reason),
          },
        }, "control");
      }
    }
    try {
      stream.onClose(code, reason);
    } catch (error) {
      logRelayWarning("stream_isolation_callback_failed", {
        gatewayId: stream.gatewayId,
        connectionId: connectionId ?? connection?.connectionId,
        frameType: "stream-close",
        streamId,
        reason,
      }, error);
    }
  }

  private recordTraffic(
    gatewayId: string,
    delta: Parameters<RelayRegistryStore["recordTraffic"]>[1],
    quality: RelayQualityDelta = {},
  ): void {
    this.store.recordTraffic(gatewayId, delta);
    this.analytics?.recordTraffic(gatewayId, delta, this.concurrency(), new Date(), quality);
  }

  private recordStreamClosed(stream: RelayStreamRecord): void {
    this.analytics?.recordQuality?.({
      wsClosedCount: 1,
      wsDurationSumS: Math.round((Date.now() - stream.openedAt) / 1_000),
    }, this.concurrency());
  }

  private concurrency() {
    return {
      onlineGateways: this.registry.size,
      appWebSockets: this.streams.size,
    };
  }

  /** Gateway 离线是用户感知最强的失败，单独计数以便运营看板区分“Gateway 没开”与 Relay 故障。 */
  private requireConnectionCounted(gatewayId: string) {
    try {
      return this.requireConnection(gatewayId);
    } catch (error) {
      if (error instanceof RelayRouteError && error.code === "relay_gateway_offline") {
        this.analytics?.recordQuality?.({ offlineCount: 1 }, this.concurrency());
      }
      throw error;
    }
  }

  private send(
    socket: WebSocket,
    frame: RelayFrame,
    priority: "control" | "data",
  ): void {
    const serialized = JSON.stringify(frame);
    const size = Buffer.byteLength(serialized, "utf8");
    if (size > this.config.maxFrameBytes) {
      throw new RelayRouteError("relay_payload_too_large", {
        frameBytes: size,
        bufferedBytes: socket.bufferedAmount,
      });
    }
    const bufferedLimit = priority === "control"
      ? this.config.maxBufferedBytes + CONTROL_FRAME_RESERVE_BYTES
      : this.config.maxBufferedBytes;
    if (socket.bufferedAmount + size > bufferedLimit) {
      throw new RelayRouteError("relay_gateway_slow", {
        frameBytes: size,
        bufferedBytes: socket.bufferedAmount,
      });
    }
    socket.send(serialized);
  }
}

function relayErrorMetrics(error: unknown): {
  frameBytes?: number;
  bufferedBytes?: number;
} {
  return error instanceof RelayRouteError ? error.details : {};
}
