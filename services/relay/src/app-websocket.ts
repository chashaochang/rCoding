import type http from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import type { RelayConfig } from "./config.js";
import { gatewayRouteFromUrl } from "./host-routing.js";
import { sanitizeRelayHeaders } from "./app-http-proxy.js";
import { buildForwardingHeaders, resolveRequestId } from "./relay-forwarding.js";
import { RelayRouteError, type RelayRouter } from "./relay-router.js";
import { closeWebSocketSafely } from "./websocket-close.js";

export class AppWebSocketEndpoint {
  private readonly websocketServer: WebSocketServer;

  constructor(
    private readonly config: RelayConfig,
    private readonly router: RelayRouter,
  ) {
    this.websocketServer = new WebSocketServer({
      noServer: true,
      maxPayload: config.maxFrameBytes,
    });
  }

  handleUpgrade(
    request: http.IncomingMessage,
    socket: Parameters<WebSocketServer["handleUpgrade"]>[1],
    head: Buffer,
  ): boolean {
    const route = gatewayRouteFromUrl(request.url);
    if (!route || !isGatewayWebSocketPath(route.upstreamPath)) {
      return false;
    }
    this.websocketServer.handleUpgrade(request, socket, head, (websocket) => {
      this.bindSocket(
        route.gatewayId,
        route.publicPathPrefix,
        route.upstreamPath,
        request,
        websocket,
      );
    });
    return true;
  }

  close(): void {
    this.websocketServer.close();
  }

  private bindSocket(
    gatewayId: string,
    publicPathPrefix: string,
    upstreamPath: string,
    request: http.IncomingMessage,
    socket: WebSocket,
  ): void {
    if (this.config.requireE2ee && !isE2eeWebSocketPath(upstreamPath)) {
      closeAppSocket(
        socket,
        4426,
        "relay_e2ee_required",
        "拒绝未启用端到端加密的明文 WebSocket",
      );
      return;
    }
    let streamId: string;
    try {
      streamId = this.router.openStream(
        gatewayId,
        upstreamPath,
        {
          ...sanitizeRelayHeaders(request.headers),
          ...buildForwardingHeaders({
            config: this.config,
            publicPathPrefix,
            request,
            requestId: resolveRequestId(request.headers["x-request-id"]),
          }),
        },
        {
          onData: (data, binary) => {
            if (socket.bufferedAmount + data.length > this.config.maxBufferedBytes) {
              socket.terminate();
              return;
            }
            socket.send(data, { binary });
          },
          onClose: (code, reason) => {
            closeAppSocket(socket, code, reason, "转发 Gateway 关闭事件");
          },
        },
      );
    } catch (error) {
      closeAppSocket(
        socket,
        1013,
        error instanceof RelayRouteError ? error.code : "relay_unavailable",
        "拒绝不可用 Gateway 流",
      );
      return;
    }

    socket.on("message", (data, isBinary) => {
      try {
        this.router.sendStreamData(streamId, rawDataToBuffer(data), isBinary);
      } catch (error) {
        closeAppSocket(
          socket,
          1013,
          error instanceof RelayRouteError ? error.code : "relay_unavailable",
          "转发 App 数据失败",
        );
      }
    });
    socket.on("close", (code, reason) => {
      this.router.closeStream(streamId, code, reason.toString() || "app_closed");
    });
  }
}

function isGatewayWebSocketPath(path: string): boolean {
  return /^(?:\/e2ee\/ws|\/ws|\/console-ws)(?:\?|$)/.test(path);
}

function isE2eeWebSocketPath(path: string): boolean {
  return /^\/e2ee\/ws(?:\?|$)/.test(path);
}

function rawDataToBuffer(data: import("ws").RawData): Buffer {
  if (Buffer.isBuffer(data)) {
    return data;
  }
  if (Array.isArray(data)) {
    return Buffer.concat(data);
  }
  return Buffer.from(data);
}

function closeAppSocket(
  socket: WebSocket,
  code: unknown,
  reason: unknown,
  context: string,
): void {
  const result = closeWebSocketSafely(socket, code, reason);
  if (result.codeWasNormalized) {
    console.warn(
      `[relay-websocket] ${context}时收到不可发送的关闭码，已降级: ${String(code)} -> ${result.code}`,
    );
  }
  if (result.closeFailed) {
    console.warn(`[relay-websocket] ${context}时关闭帧发送失败，已终止当前 App 连接`);
  }
}
