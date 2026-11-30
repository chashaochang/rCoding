import type http from "node:http";
import { randomUUID } from "node:crypto";
import { WebSocketServer, type WebSocket } from "ws";
import type { RelayAnalyticsStore } from "./analytics-store.js";
import type { RelayConfig } from "./config.js";
import type { GatewayConnectionRegistry } from "./connection-registry.js";
import { parseRelayFrame } from "./protocol-runtime.js";
import { RELAY_PROTOCOL_VERSION, type RelayFrame } from "./protocol.js";
import type { RelayRouter } from "./relay-router.js";
import { logRelayWarning } from "./relay-observability.js";

const CONTROL_FRAME_RESERVE_BYTES = 64 * 1024;

export class GatewayWebSocketEndpoint {
  private readonly websocketServer: WebSocketServer;
  private heartbeatTimer: NodeJS.Timeout | undefined;

  constructor(
    private readonly config: RelayConfig,
    private readonly registry: GatewayConnectionRegistry,
    private readonly router: RelayRouter,
    private readonly analytics?: Pick<RelayAnalyticsStore, "recordConcurrency">,
  ) {
    this.websocketServer = new WebSocketServer({
      noServer: true,
      maxPayload: config.maxFrameBytes,
    });
    this.websocketServer.on("connection", (socket) => this.onConnection(socket));
  }

  handleUpgrade(
    request: http.IncomingMessage,
    socket: Parameters<WebSocketServer["handleUpgrade"]>[1],
    head: Buffer,
  ): void {
    this.websocketServer.handleUpgrade(request, socket, head, (websocket) => {
      this.websocketServer.emit("connection", websocket, request);
    });
  }

  startHeartbeat(): void {
    if (this.heartbeatTimer) {
      return;
    }
    this.heartbeatTimer = setInterval(() => {
      const now = Date.now();
      for (const gatewayId of this.registry.closeStale(now, this.config.heartbeatTimeoutMs)) {
        this.router.handleGatewayDisconnected(gatewayId);
      }
      for (const record of this.registry.list()) {
        const connection = this.registry.get(record.gatewayId);
        if (!connection) {
          continue;
        }
        this.safeSend(connection.socket, {
          version: RELAY_PROTOCOL_VERSION,
          type: "ping",
          payload: { timestamp: new Date(now).toISOString() },
        }, {
          gatewayId: record.gatewayId,
          connectionId: connection.connectionId,
          frameType: "ping",
        });
      }
      this.analytics?.recordConcurrency({
        onlineGateways: this.registry.size,
        appWebSockets: this.router.streamCount,
      }, new Date(now));
    }, this.config.heartbeatIntervalMs);
    this.heartbeatTimer.unref?.();
  }

  close(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = undefined;
    }
    this.websocketServer.close();
  }

  private onConnection(socket: WebSocket): void {
    let gatewayId: string | undefined;
    const connectionId = randomUUID();
    const registrationTimer = setTimeout(() => {
      if (!gatewayId) {
        socket.close(1008, "gateway_registration_timeout");
      }
    }, 10_000);
    registrationTimer.unref?.();

    socket.on("message", (data, isBinary) => {
      if (isBinary) {
        socket.close(1003, "binary_gateway_frame_not_supported");
        return;
      }
      const parsed = parseRelayFrame(data.toString("utf8"), this.config.maxFrameBytes);
      if (!parsed.ok || !parsed.frame) {
        logRelayWarning("control_frame_rejected", {
          gatewayId,
          connectionId,
          frameBytes: Buffer.byteLength(data.toString("utf8"), "utf8"),
          reason: parsed.error ?? "relay_frame_invalid",
        });
        socket.close(1008, parsed.error ?? "relay_frame_invalid");
        return;
      }

      if (!gatewayId) {
        if (parsed.frame.type !== "gateway-register") {
          socket.close(1008, "gateway_registration_required");
          return;
        }
        const candidateId = parsed.frame.payload.gatewayId;
        if (!this.registry.authenticate(candidateId, parsed.frame.payload.token)) {
          socket.close(1008, "gateway_authentication_failed");
          return;
        }
        try {
          this.registry.register(
            candidateId,
            parsed.frame.payload.gatewayVersion,
            socket,
            Date.now(),
            connectionId,
          );
        } catch (error) {
          socket.close(1013, error instanceof Error ? error.message : "gateway_capacity_reached");
          return;
        }
        gatewayId = candidateId;
        clearTimeout(registrationTimer);
        const readySent = this.safeSend(socket, {
          version: RELAY_PROTOCOL_VERSION,
          type: "gateway-ready",
          payload: { gatewayId },
        }, {
          gatewayId,
          connectionId,
          frameType: "gateway-ready",
        });
        if (!readySent) {
          this.registry.unregister(gatewayId, socket);
          socket.close(1013, "gateway_registration_backpressure");
        }
        return;
      }

      try {
        this.router.handleGatewayFrame(gatewayId, parsed.frame, connectionId);
      } catch (error) {
        logRelayWarning("gateway_frame_handling_failed", {
          gatewayId,
          connectionId,
          frameType: parsed.frame.type,
          requestId: parsed.frame.requestId,
          streamId: parsed.frame.streamId,
        }, error);
      }
    });

    socket.on("error", (error) => {
      logRelayWarning("gateway_control_connection_error", {
        gatewayId,
        connectionId,
      }, error);
    });

    socket.on("close", () => {
      clearTimeout(registrationTimer);
      if (!gatewayId) {
        return;
      }
      if (this.registry.unregister(gatewayId, socket)) {
        this.router.handleGatewayDisconnected(gatewayId);
      }
    });
  }

  private safeSend(
    socket: WebSocket,
    frame: RelayFrame,
    context: {
      gatewayId?: string;
      connectionId: string;
      frameType: string;
    },
  ): boolean {
    const serialized = JSON.stringify(frame);
    const frameBytes = Buffer.byteLength(serialized, "utf8");
    if (frameBytes > this.config.maxFrameBytes) {
      logRelayWarning("control_frame_too_large", {
        ...context,
        frameBytes,
        bufferedBytes: socket.bufferedAmount,
      });
      return false;
    }
    if (
      socket.bufferedAmount + frameBytes
      > this.config.maxBufferedBytes + CONTROL_FRAME_RESERVE_BYTES
    ) {
      logRelayWarning("control_frame_backpressure", {
        ...context,
        frameBytes,
        bufferedBytes: socket.bufferedAmount,
      });
      return false;
    }
    socket.send(serialized);
    return true;
  }
}
