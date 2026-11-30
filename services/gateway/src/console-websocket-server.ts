import http from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import { isAuthorizedRequest } from "./auth.js";
import type { GatewayConfig } from "./config.js";
import type { CodexSessionManager } from "./codex-session-manager.js";
import type { ServerMessage } from "./protocol.js";
import {
  onWebSocketClientSnapshotChange,
  webSocketClientRegistry,
  type WebSocketClientRecord,
  type WebSocketClientSnapshot,
} from "./websocket-client-registry.js";

export interface ConsoleSnapshot {
  generatedAt: string;
  revision?: number;
  summary: unknown;
  serverHealth: unknown;
  activityFeed?: unknown;
  clients?: WebSocketClientSnapshot;
  sessions?: unknown;
}

export interface ConsoleSessionEventNotice {
  key: string;
  type: ServerMessage["type"];
  sessionId: string;
  timestamp: string;
}

export type ConsoleSocketMessage =
  | {
      type: "console-ready";
      timestamp: string;
      payload: {
        gatewayName: string;
        snapshotDebounceMs: number;
        connectionId?: string;
      };
    }
  | {
      type: "console-snapshot";
      timestamp: string;
      payload: Omit<ConsoleSnapshot, "activityFeed">;
    }
  | {
      type: "console-sessions-update";
      timestamp: string;
      payload: {
        revision: number;
        sessions: unknown[];
        events: ConsoleSessionEventNotice[];
        requiresReconcile: boolean;
      };
    }
  | {
      type: "console-clients-update";
      timestamp: string;
      payload: WebSocketClientSnapshot;
    }
  | {
      type: "console-error";
      timestamp: string;
      payload: {
        message: string;
      };
    };

export interface AttachConsoleWebSocketOptions {
  debounceMs?: number;
  getSessionsByIds?: (sessionIds: string[]) => unknown[] | Promise<unknown[]>;
}

export interface ConsoleSnapshotRequest {
  includeSessions: boolean;
  compact?: boolean;
}

type SnapshotProvider = (
  request: ConsoleSnapshotRequest,
) => Promise<ConsoleSnapshot>;

interface ConsoleClient {
  socket: WebSocket;
  client: WebSocketClientRecord;
}

const DEFAULT_DEBOUNCE_MS = 800;
const DEFAULT_SESSION_UPDATE_DEBOUNCE_MS = 250;
const MAX_UPDATED_SESSIONS = 100;
const MAX_EVENT_NOTICES = 200;

function initialSnapshot(
  snapshot: ConsoleSnapshot,
  revision: number,
): Omit<ConsoleSnapshot, "activityFeed"> {
  const { activityFeed: _unusedActivityFeed, ...payload } = snapshot;
  return { ...payload, revision };
}

function eventEntityId(message: ServerMessage): string {
  if (message.type === "approval-requested" || message.type === "approval-resolved") {
    return message.payload.approval.id;
  }
  if (message.type === "input-requested" || message.type === "input-resolved") {
    return message.payload.request.id;
  }
  if (message.type === "session-subagent-output") {
    return message.payload.threadId;
  }
  return message.requestId ?? "";
}

function eventNotice(message: ServerMessage): ConsoleSessionEventNotice | undefined {
  const sessionId = message.sessionId ?? ("sessionId" in message.payload ? message.payload.sessionId : "");
  if (!sessionId || message.type === "gateway-ready" || message.type === "pong") {
    return undefined;
  }
  const entityId = eventEntityId(message);
  const collapseByType = message.type === "session-status"
    || message.type === "session-output"
    || message.type === "session-timeline"
    || message.type === "session-subagent-output"
    || message.type === "session-plan-updated"
    || message.type === "session-subagents-updated";
  return {
    key: collapseByType
      ? `${sessionId}:${message.type}${entityId ? `:${entityId}` : ""}`
      : `${sessionId}:${message.type}:${entityId || message.timestamp}`,
    type: message.type,
    sessionId,
    timestamp: message.timestamp,
  };
}

function sendJson(socket: WebSocket, message: ConsoleSocketMessage): void {
  if (socket.readyState !== socket.OPEN) {
    return;
  }
  const serialized = JSON.stringify(message);
  if (socket.bufferedAmount + Buffer.byteLength(serialized, "utf8") > 8 * 1024 * 1024) {
    socket.terminate();
    return;
  }
  socket.send(serialized);
}

function headerString(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value.join(" ") : value;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Console 快照生成失败";
}

export function attachConsoleWebSocketServer(
  server: http.Server,
  config: GatewayConfig,
  sessionManager: Pick<CodexSessionManager, "onSessionEvent">,
  buildSnapshot: SnapshotProvider,
  options: AttachConsoleWebSocketOptions = {},
): WebSocketServer {
  const debounceMs = Math.max(100, Math.trunc(options.debounceMs ?? DEFAULT_DEBOUNCE_MS));
  const sessionUpdateDebounceMs = Math.max(
    100,
    Math.trunc(options.debounceMs ?? DEFAULT_SESSION_UPDATE_DEBOUNCE_MS),
  );
  const websocketServer = new WebSocketServer({
    noServer: true,
  });
  const clients = new Set<ConsoleClient>();
  let sessionUpdateTimer: ReturnType<typeof setTimeout> | undefined;
  let sessionUpdateInFlight = false;
  let sessionUpdateQueued = false;
  let sessionRevision = 0;
  const pendingSessionIds = new Set<string>();
  const pendingEventNotices = new Map<string, ConsoleSessionEventNotice>();

  async function sendSnapshotTo(
    socket: WebSocket,
    request: ConsoleSnapshotRequest,
  ): Promise<void> {
    try {
      const snapshot = await buildSnapshot(request);
      sendJson(socket, {
        type: "console-snapshot",
        timestamp: new Date().toISOString(),
        payload: initialSnapshot(snapshot, sessionRevision),
      });
    } catch (error) {
      sendJson(socket, {
        type: "console-error",
        timestamp: new Date().toISOString(),
        payload: {
          message: errorMessage(error),
        },
      });
    }
  }

  function broadcast(message: ConsoleSocketMessage): void {
    for (const client of clients) {
      sendJson(client.socket, message);
    }
  }

  async function broadcastSessionUpdate(): Promise<void> {
    if (clients.size === 0 || pendingSessionIds.size === 0) {
      return;
    }
    if (sessionUpdateInFlight) {
      sessionUpdateQueued = true;
      return;
    }
    sessionUpdateInFlight = true;
    const allSessionIds = [...pendingSessionIds];
    const allEvents = [...pendingEventNotices.values()];
    pendingSessionIds.clear();
    pendingEventNotices.clear();
    const sessionIds = allSessionIds.slice(0, MAX_UPDATED_SESSIONS);
    const events = allEvents.slice(0, MAX_EVENT_NOTICES);
    let requiresReconcile = allSessionIds.length > sessionIds.length
      || allEvents.length > events.length;
    try {
      const sessions = options.getSessionsByIds
        ? await options.getSessionsByIds(sessionIds)
        : [];
      if (sessions.length !== sessionIds.length) {
        requiresReconcile = true;
      }
      sessionRevision += 1;
      broadcast({
        type: "console-sessions-update",
        timestamp: new Date().toISOString(),
        payload: {
          revision: sessionRevision,
          sessions,
          events,
          requiresReconcile,
        },
      });
    } catch (error) {
      broadcast({
        type: "console-error",
        timestamp: new Date().toISOString(),
        payload: { message: errorMessage(error) },
      });
    } finally {
      sessionUpdateInFlight = false;
      if (sessionUpdateQueued || pendingSessionIds.size > 0) {
        sessionUpdateQueued = false;
        scheduleSessionUpdate();
      }
    }
  }

  function scheduleSessionUpdate(): void {
    if (clients.size === 0 || sessionUpdateTimer) {
      return;
    }
    sessionUpdateTimer = setTimeout(() => {
      sessionUpdateTimer = undefined;
      void broadcastSessionUpdate();
    }, sessionUpdateDebounceMs);
    sessionUpdateTimer.unref?.();
  }

  server.on("upgrade", (request, socket, head) => {
    const requestUrl = new URL(request.url ?? "/console-ws", `http://${request.headers.host ?? "127.0.0.1"}`);
    if (requestUrl.pathname !== "/console-ws") {
      return;
    }
    if (!isAuthorizedRequest(request, config)) {
      socket.destroy();
      return;
    }
    websocketServer.handleUpgrade(request, socket, head, (websocket) => {
      websocketServer.emit("connection", websocket, request);
    });
  });

  const unsubscribeSessionEvents = sessionManager.onSessionEvent((message) => {
    const notice = eventNotice(message);
    if (!notice) {
      return;
    }
    pendingSessionIds.add(notice.sessionId);
    pendingEventNotices.set(notice.key, notice);
    scheduleSessionUpdate();
  });
  const unsubscribeClientEvents = onWebSocketClientSnapshotChange(() => {
    if (clients.size === 0) {
      return;
    }
    broadcast({
      type: "console-clients-update",
      timestamp: new Date().toISOString(),
      payload: webSocketClientRegistry.snapshot(),
    });
  });

  websocketServer.on("connection", (socket, request) => {
    if (!isAuthorizedRequest(request, config)) {
      socket.close(1008, "unauthorized");
      return;
    }

    const requestUrl = new URL(request.url ?? "/console-ws", `http://${request.headers.host ?? "127.0.0.1"}`);
    const clientRecord = webSocketClientRegistry.register({
      endpoint: "console",
      clientType: requestUrl.searchParams.get("clientType") ?? "console",
      clientInstanceId: requestUrl.searchParams.get("clientInstanceId"),
      viewId: requestUrl.searchParams.get("viewId"),
      userAgent: headerString(request.headers["user-agent"]),
      remoteAddress: request.socket.remoteAddress,
    });
    const client: ConsoleClient = { socket, client: clientRecord };
    clients.add(client);
    sendJson(socket, {
      type: "console-ready",
      timestamp: new Date().toISOString(),
      payload: {
        gatewayName: config.gatewayName,
        snapshotDebounceMs: debounceMs,
        connectionId: clientRecord.connectionId,
      },
    });
    void sendSnapshotTo(socket, {
      ...(requestUrl.searchParams.get("view") === "console" ? { compact: true } : {}),
      includeSessions:
        requestUrl.searchParams.get("sessionListMode") !== "paginated",
    });

    socket.on("close", () => {
      webSocketClientRegistry.unregister(client.client.connectionId);
      clients.delete(client);
    });
  });

  websocketServer.on("close", () => {
    if (sessionUpdateTimer) {
      clearTimeout(sessionUpdateTimer);
      sessionUpdateTimer = undefined;
    }
    unsubscribeSessionEvents();
    unsubscribeClientEvents();
  });

  return websocketServer;
}
