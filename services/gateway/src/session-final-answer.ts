import type { SessionTimelineEntry } from "./session-history.js";

export interface FinalAnswerOptions {
  allowLegacyFallback?: boolean;
}

export function finalAnswerFromSessionEvents(
  entries: SessionTimelineEntry[],
  options: FinalAnswerOptions = {},
): string | undefined {
  let fallback: string | undefined;
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const message = entries[index]?.message;
    if (
      message?.type !== "session-output"
      || message.payload.eventType !== "item/completed"
    ) {
      continue;
    }
    const item = message.payload.jsonPayload?.item;
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      continue;
    }
    const record = item as Record<string, unknown>;
    if (record.type !== "agentMessage" || typeof record.text !== "string") {
      continue;
    }
    const text = record.text.trim();
    if (!text) {
      continue;
    }
    if (record.phase === "final_answer") {
      return text;
    }
    if (options.allowLegacyFallback) {
      fallback ??= text;
    }
  }
  return fallback;
}

