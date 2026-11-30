import type { SessionMemoryCitationPayload } from "./protocol.js";

const MAX_CITATION_ENTRIES = 8;
const MAX_CITATION_ENTRY_SCAN = 32;
const MAX_SOURCE_THREADS = 20;
const MAX_SOURCE_THREAD_SCAN = 80;
const MAX_NOTE_CHARACTERS = 240;

export function normalizeSessionMemoryCitation(
  sessionId: string,
  params: Record<string, unknown>,
): SessionMemoryCitationPayload | undefined {
  const item = asRecord(params.item);
  if (item.type !== "agentMessage") {
    return undefined;
  }

  const citation = asRecord(item.memoryCitation);
  const rawEntries = Array.isArray(citation.entries) ? citation.entries : [];
  const entries: SessionMemoryCitationPayload["entries"] = [];
  for (const rawEntry of rawEntries.slice(0, MAX_CITATION_ENTRY_SCAN)) {
    if (entries.length >= MAX_CITATION_ENTRIES) {
      break;
    }
    const note = sanitizeCitationNote(asRecord(rawEntry).note);
    if (!note) {
      continue;
    }
    entries.push({
      note,
      sourceLabel: `历史记忆 ${entries.length + 1}`,
    });
  }
  if (entries.length === 0) {
    return undefined;
  }

  const sourceThreads = new Set<string>();
  const rawThreadIds = Array.isArray(citation.threadIds)
    ? citation.threadIds
    : [];
  for (const value of rawThreadIds.slice(0, MAX_SOURCE_THREAD_SCAN)) {
    if (sourceThreads.size >= MAX_SOURCE_THREADS) {
      break;
    }
    if (typeof value === "string" && value.trim()) {
      sourceThreads.add(value.trim());
    }
  }

  return {
    sessionId,
    turnId: readNonEmptyString(params.turnId),
    itemId: readNonEmptyString(item.id),
    entries,
    sourceThreadCount: sourceThreads.size,
  };
}

function sanitizeCitationNote(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }

  const normalized = value
    .replace(/\bCODEX_HOME(?:[\\/][^\s，。；;、,)）\]}]*)?/giu, "[路径已隐藏]")
    .replace(/[A-Za-z]:[\\/][^\s，。；;、,)）\]}]*/gu, "[路径已隐藏]")
    .replace(/~[\\/][^\s，。；;、,)）\]}]*/gu, "[路径已隐藏]")
    .replace(/\/(?:[^\s，。；;、,)）\]}]+[\\/]?)+/gu, "[路径已隐藏]")
    .replace(/(?:\.\.[\\/])+[^\s，。；;、,)）\]}]*/gu, "[路径已隐藏]")
    .replace(/\s+/gu, " ")
    .trim();
  if (!normalized) {
    return "";
  }

  return Array.from(normalized).slice(0, MAX_NOTE_CHARACTERS).join("");
}

function readNonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}
