import type { SessionTurnFileChanges } from "./session-change-index.js";
import type { ClientSessionEventPage } from "./session-event-page.js";
import type { SessionTimelineEntry } from "./session-history.js";

export interface SessionEventTurnFileMetadataReader {
  getTurnFileCounts: (
    turnIds: Iterable<string>,
  ) => Promise<Record<string, number>>;
  getTurnFileChanges: (
    turnIds: Iterable<string>,
  ) => Promise<Record<string, SessionTurnFileChanges>>;
}

export interface ClientSessionEventPageWithTurnFiles
  extends ClientSessionEventPage {
  turnFileCounts: Record<string, number>;
  turnFileChanges: Record<string, SessionTurnFileChanges>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function addTurnId(turnIds: Set<string>, value: unknown): void {
  if (typeof value !== "string") {
    return;
  }
  const normalized = value.trim();
  if (normalized) {
    turnIds.add(normalized);
  }
}

export function collectSessionEventTurnIds(
  entries: SessionTimelineEntry[],
): Set<string> {
  const turnIds = new Set<string>();
  for (const entry of entries) {
    const payload = isRecord(entry.message.payload)
      ? entry.message.payload
      : undefined;
    if (!payload) {
      continue;
    }

    addTurnId(turnIds, payload.turnId);
    const jsonPayload = isRecord(payload.jsonPayload)
      ? payload.jsonPayload
      : undefined;
    addTurnId(turnIds, jsonPayload?.turnId);

    // 客户端页可能保留已物化的 session-timeline，需要同时关联其中的轮次。
    if (Array.isArray(payload.items)) {
      for (const item of payload.items) {
        if (isRecord(item)) {
          addTurnId(turnIds, item.turnId);
        }
      }
    }
  }
  return turnIds;
}

export async function enrichSessionEventPageWithTurnFiles(
  page: ClientSessionEventPage,
  reader: SessionEventTurnFileMetadataReader,
): Promise<ClientSessionEventPageWithTurnFiles> {
  const turnIds = collectSessionEventTurnIds(page.events);
  if (turnIds.size === 0) {
    return {
      ...page,
      turnFileCounts: {},
      turnFileChanges: {},
    };
  }

  const [turnFileCounts, turnFileChanges] = await Promise.all([
    reader.getTurnFileCounts(turnIds),
    reader.getTurnFileChanges(turnIds),
  ]);
  return {
    ...page,
    turnFileCounts,
    turnFileChanges,
  };
}
