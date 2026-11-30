import {
  createHash,
  createHmac,
  timingSafeEqual,
} from "node:crypto";
import type { TimelineItem } from "./agent-runtime-event.js";
import type { SessionTimelinePagePayload } from "./protocol.js";

const CURSOR_VERSION = 1;
const DEFAULT_PAGE_LIMIT = 100;
const MAX_PAGE_LIMIT = 200;

interface TimelineCursorPayload {
  version: typeof CURSOR_VERSION;
  sessionKey: string;
  beforeSequence: number;
  snapshotSequence: number;
}

export type SessionTimelinePage = SessionTimelinePagePayload;

export interface BuildSessionTimelinePageInput {
  sessionId: string;
  secret: string;
  limit?: number;
  cursor?: string;
  beforeSequence?: number;
  latestSequence: number;
  loadLatest(limit: number): TimelineItem[];
  loadBefore(beforeSequence: number, limit: number): TimelineItem[];
  hasEarlier?(beforeSequence: number): boolean;
}

export class SessionTimelineCursorError extends Error {
  constructor() {
    super("session_timeline_cursor_invalid");
  }
}

export function buildSessionTimelinePage(
  input: BuildSessionTimelinePageInput,
): SessionTimelinePage {
  const limit = normalizeLimit(input.limit);
  const currentSequence = nonNegativeInteger(input.latestSequence);
  const cursor = input.cursor?.trim()
    ? decodeCursor(input.cursor, input.sessionId, input.secret)
    : undefined;
  const boundary = cursor?.beforeSequence ?? nonNegativeInteger(input.beforeSequence ?? 0);
  const loaded = boundary > 0
    ? input.loadBefore(boundary, limit + 1)
    : input.loadLatest(limit + 1);
  const hasMore = loaded.length > limit || (loaded.length > 0 && input.hasEarlier?.(loaded[0]!.firstSequence) === true);
  const items = (hasMore ? loaded.slice(loaded.length - limit) : loaded)
    .map((item) => structuredClone(item));
  const snapshotSequence = cursor?.snapshotSequence ?? currentSequence;
  const nextBoundary = items[0]?.firstSequence;
  const nextCursor = hasMore && nextBoundary
    ? encodeCursor({
        version: CURSOR_VERSION,
        sessionKey: sessionKey(input.sessionId),
        beforeSequence: nextBoundary,
        snapshotSequence,
      }, input.secret)
    : undefined;
  return {
    items,
    limit,
    hasMore,
    ...(nextCursor ? { nextCursor } : {}),
    snapshotSequence,
    latestSequence: currentSequence,
  };
}

function encodeCursor(payload: TimelineCursorPayload, secret: string): string {
  const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${encodedPayload}.${sign(encodedPayload, secret)}`;
}

function decodeCursor(
  cursor: string,
  sessionId: string,
  secret: string,
): TimelineCursorPayload {
  const [encodedPayload, encodedSignature, ...rest] = cursor.split(".");
  if (!encodedPayload || !encodedSignature || rest.length > 0) {
    throw new SessionTimelineCursorError();
  }
  const expected = Buffer.from(sign(encodedPayload, secret), "utf8");
  const actual = Buffer.from(encodedSignature, "utf8");
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    throw new SessionTimelineCursorError();
  }
  try {
    const value = JSON.parse(
      Buffer.from(encodedPayload, "base64url").toString("utf8"),
    ) as unknown;
    if (
      !isRecord(value)
      || value.version !== CURSOR_VERSION
      || value.sessionKey !== sessionKey(sessionId)
      || typeof value.beforeSequence !== "number"
      || !Number.isInteger(value.beforeSequence)
      || value.beforeSequence <= 0
      || typeof value.snapshotSequence !== "number"
      || !Number.isInteger(value.snapshotSequence)
      || value.snapshotSequence < 0
    ) {
      throw new SessionTimelineCursorError();
    }
    return value as unknown as TimelineCursorPayload;
  } catch (error) {
    if (error instanceof SessionTimelineCursorError) {
      throw error;
    }
    throw new SessionTimelineCursorError();
  }
}

function sign(encodedPayload: string, secret: string): string {
  return createHmac("sha256", secret)
    .update(encodedPayload)
    .digest("base64url");
}

function sessionKey(sessionId: string): string {
  return createHash("sha256").update(sessionId).digest("hex");
}

function normalizeLimit(value: number | undefined): number {
  if (!Number.isFinite(value) || (value as number) <= 0) {
    return DEFAULT_PAGE_LIMIT;
  }
  return Math.min(MAX_PAGE_LIMIT, Math.trunc(value as number));
}

function nonNegativeInteger(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
