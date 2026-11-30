import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";

export type WebSocketClientType = "app" | "console" | "desktop" | "unknown";
export type WebSocketClientEndpoint = "session" | "console";

export interface WebSocketClientRegistrationInput {
  endpoint: WebSocketClientEndpoint;
  clientType?: string | null;
  clientInstanceId?: string | null;
  viewId?: string | null;
  sessionId?: string;
  includeRaw?: boolean;
  userAgent?: string;
  remoteAddress?: string;
}

export interface WebSocketClientRecord {
  connectionId: string;
  endpoint: WebSocketClientEndpoint;
  clientType: WebSocketClientType;
  clientInstanceId?: string;
  viewId?: string;
  sessionId?: string;
  includeRaw: boolean;
  userAgent?: string;
  remoteAddress?: string;
  connectedAt: string;
}

export interface WebSocketClientSnapshot {
  sampledAt: string;
  totalClients: number;
  totalConnections: number;
  sessionConnections: number;
  consoleConnections: number;
  byType: Record<WebSocketClientType, number>;
  connectionsByType: Record<WebSocketClientType, number>;
}

const CLIENT_TYPES: WebSocketClientType[] = ["app", "console", "desktop", "unknown"];

function emptyTypeCounts(): Record<WebSocketClientType, number> {
  return {
    app: 0,
    console: 0,
    desktop: 0,
    unknown: 0,
  };
}

export function normalizeWebSocketClientType(value: string | null | undefined): WebSocketClientType {
  const normalized = String(value ?? "").trim().toLowerCase();
  return CLIENT_TYPES.includes(normalized as WebSocketClientType)
    ? normalized as WebSocketClientType
    : "unknown";
}

function normalizeOptionalId(value: string | null | undefined): string | undefined {
  const normalized = String(value ?? "").trim();
  if (!normalized) {
    return undefined;
  }
  return normalized.slice(0, 96);
}

export class WebSocketClientRegistry {
  private readonly clients = new Map<string, WebSocketClientRecord>();
  private readonly events = new EventEmitter();

  register(input: WebSocketClientRegistrationInput): WebSocketClientRecord {
    const record: WebSocketClientRecord = {
      connectionId: randomUUID(),
      endpoint: input.endpoint,
      clientType: normalizeWebSocketClientType(input.clientType),
      clientInstanceId: normalizeOptionalId(input.clientInstanceId),
      viewId: normalizeOptionalId(input.viewId),
      sessionId: input.sessionId,
      includeRaw: input.includeRaw ?? false,
      userAgent: input.userAgent,
      remoteAddress: input.remoteAddress,
      connectedAt: new Date().toISOString(),
    };
    this.clients.set(record.connectionId, record);
    this.events.emit("change");
    return record;
  }

  unregister(connectionId: string): void {
    if (!this.clients.delete(connectionId)) {
      return;
    }
    this.events.emit("change");
  }

  snapshot(now = new Date()): WebSocketClientSnapshot {
    const byType = emptyTypeCounts();
    const connectionsByType = emptyTypeCounts();
    const uniqueClients = new Map<string, WebSocketClientType>();
    let sessionConnections = 0;
    let consoleConnections = 0;

    for (const client of this.clients.values()) {
      connectionsByType[client.clientType] += 1;
      if (client.endpoint === "session") {
        sessionConnections += 1;
      } else if (client.endpoint === "console") {
        consoleConnections += 1;
      }

      // 同一个浏览器会同时有 /console-ws 和会话 /ws，按实例 ID 只算一个客户端。
      const uniqueKey = client.clientInstanceId
        ? `${client.clientType}:${client.clientInstanceId}`
        : client.connectionId;
      uniqueClients.set(uniqueKey, client.clientType);
    }

    for (const clientType of uniqueClients.values()) {
      byType[clientType] += 1;
    }

    return {
      sampledAt: now.toISOString(),
      totalClients: uniqueClients.size,
      totalConnections: this.clients.size,
      sessionConnections,
      consoleConnections,
      byType,
      connectionsByType,
    };
  }

  onChange(listener: () => void): () => void {
    this.events.on("change", listener);
    return () => {
      this.events.off("change", listener);
    };
  }

  clearForTests(): void {
    this.clients.clear();
    this.events.emit("change");
  }
}

export const webSocketClientRegistry = new WebSocketClientRegistry();

export function getWebSocketClientSnapshot(now = new Date()): WebSocketClientSnapshot {
  return webSocketClientRegistry.snapshot(now);
}

export function onWebSocketClientSnapshotChange(listener: () => void): () => void {
  return webSocketClientRegistry.onChange(listener);
}
