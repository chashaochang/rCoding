const TERMINAL_SESSION_STATUSES = new Set([
  "completed",
  "failed",
  "cancelled",
]);

function normalizedStatus(session) {
  return String(session?.status || "").trim().toLowerCase();
}

export function shouldReconcileTerminalSession(previousSession, nextSession) {
  const previousStatus = normalizedStatus(previousSession);
  const nextStatus = normalizedStatus(nextSession);
  return !TERMINAL_SESSION_STATUSES.has(previousStatus)
    && TERMINAL_SESSION_STATUSES.has(nextStatus);
}

