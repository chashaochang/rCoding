import { randomUUID } from "node:crypto";
import type { WebSocket } from "ws";
import type { RelayAnalyticsStore } from "./analytics-store.js";
import type { RelayRegistryStore } from "./registry-store.js";

export interface GatewayConnectionRecord {
  gatewayId: string;
  gatewayVersion: string;
  socket: WebSocket;
  connectionId: string;
  connectedAt: string;
  lastSeenAt: number;
  inFlightRequests: number;
  appWebSockets: number;
}

export interface GatewayConnectionSnapshot {
  gatewayId: string;
  gatewayVersion: string;
  connectedAt: string;
  lastSeenAt: string;
  inFlightRequests: number;
  appWebSockets: number;
}

export class GatewayConnectionRegistry {
  private readonly connections = new Map<string, GatewayConnectionRecord>();

  constructor(
    private readonly store: RelayRegistryStore,
    private readonly maxOnlineGateways: number,
    private readonly analytics?: Pick<RelayAnalyticsStore, "recordGatewayConnected">,
  ) {}

  register(
    gatewayId: string,
    gatewayVersion: string,
    socket: WebSocket,
    now = Date.now(),
    connectionId = randomUUID(),
  ): GatewayConnectionRecord {
    const existing = this.connections.get(gatewayId);
    if (!existing && this.connections.size >= this.maxOnlineGateways) {
      throw new Error("relay_online_gateway_capacity_reached");
    }
    if (existing && existing.socket !== socket) {
      existing.socket.close(4001, "replaced_by_new_connection");
    }
    const record: GatewayConnectionRecord = {
      gatewayId,
      gatewayVersion,
      socket,
      connectionId,
      connectedAt: new Date(now).toISOString(),
      lastSeenAt: now,
      inFlightRequests: 0,
      appWebSockets: 0,
    };
    this.connections.set(gatewayId, record);
    this.store.recordConnected(gatewayId, gatewayVersion, new Date(now));
    this.analytics?.recordGatewayConnected(
      gatewayId,
      gatewayVersion,
      this.connections.size,
      new Date(now),
    );
    return record;
  }

  authenticate(gatewayId: string, token: string): boolean {
    return this.store.authenticate(gatewayId, token);
  }

  get(gatewayId: string): GatewayConnectionRecord | undefined {
    return this.connections.get(gatewayId);
  }

  touch(gatewayId: string, now = Date.now()): void {
    const record = this.connections.get(gatewayId);
    if (record) {
      record.lastSeenAt = now;
    }
  }

  unregister(gatewayId: string, socket?: WebSocket): GatewayConnectionRecord | undefined {
    const record = this.connections.get(gatewayId);
    if (!record || (socket && record.socket !== socket)) {
      return undefined;
    }
    this.connections.delete(gatewayId);
    return record;
  }

  disconnect(gatewayId: string, reason = "admin_disconnect"): boolean {
    const record = this.connections.get(gatewayId);
    if (!record) {
      return false;
    }
    this.connections.delete(gatewayId);
    record.socket.close(4002, reason);
    return true;
  }

  closeStale(now: number, timeoutMs: number): string[] {
    const closed: string[] = [];
    for (const record of this.connections.values()) {
      if (now - record.lastSeenAt <= timeoutMs) {
        continue;
      }
      this.connections.delete(record.gatewayId);
      record.socket.terminate();
      closed.push(record.gatewayId);
    }
    return closed;
  }

  list(): GatewayConnectionSnapshot[] {
    return [...this.connections.values()].map((record) => ({
      gatewayId: record.gatewayId,
      gatewayVersion: record.gatewayVersion,
      connectedAt: record.connectedAt,
      lastSeenAt: new Date(record.lastSeenAt).toISOString(),
      inFlightRequests: record.inFlightRequests,
      appWebSockets: record.appWebSockets,
    }));
  }

  get size(): number {
    return this.connections.size;
  }
}
