import type { RemoteSession } from "./session.js";
import type { SessionBusyError, SessionBusyReason } from "./session-turn-lock.js";

export interface SessionBusyPayload {
  error: "session_busy";
  message: string;
  sessionId: string;
  busyReason: SessionBusyReason;
  session?: RemoteSession;
}

export function buildSessionBusyPayload(
  error: SessionBusyError,
  session: RemoteSession | undefined,
): SessionBusyPayload {
  return {
    error: "session_busy",
    message: error.message,
    sessionId: error.sessionId,
    busyReason: error.reason,
    ...(session ? { session } : {}),
  };
}
