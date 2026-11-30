import test from "node:test";
import assert from "node:assert/strict";
import { buildSessionBusyPayload } from "./session-busy-response.js";
import { SessionBusyError } from "./session-turn-lock.js";
import type { RemoteSession } from "./session.js";

test("session_busy 响应携带忙碌原因和当前会话", () => {
  const session: RemoteSession = {
    id: "session-1",
    title: "测试会话",
    workspacePath: "/tmp",
    status: "starting",
    canResume: true,
    resumeStatus: "resumable",
    command: "codex app-server",
    args: ["thread/start", "turn/start"],
    prompt: "测试",
    createdAt: "2026-07-30T01:00:00.000Z",
    lastUpdatedAt: "2026-07-30T01:00:01.000Z",
  };
  const error = new SessionBusyError("session-1", "active_session");

  assert.deepEqual(buildSessionBusyPayload(error, session), {
    error: "session_busy",
    message: error.message,
    sessionId: "session-1",
    busyReason: "active_session",
    session,
  });
});
