import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import test from "node:test";
import { SessionStore } from "./session-store.js";
import { sessionTypeOf, type RemoteSession } from "./session.js";

function createSession(index: number): RemoteSession {
  const assistant = index % 2 === 1;
  const timestamp = new Date(Date.UTC(2026, 7, 19, 0, 0, index)).toISOString();
  return {
    id: `session-${index}`,
    sessionType: assistant ? "assistant" : "development",
    provider: "codex",
    providerSessionId: `thread-${index}`,
    title: assistant ? `日常问答 ${index}` : `研发任务 ${index}`,
    workspacePath: assistant ? "" : `/data/project-${index % 20}`,
    status: index % 5 === 0 ? "running" : "completed",
    command: "codex app-server",
    args: ["thread/start", "turn/start"],
    prompt: "test",
    createdAt: timestamp,
    lastUpdatedAt: timestamp,
  };
}

test("1000 个混合会话列表与分类不触发运行时路径解析", () => {
  const sessions = Array.from({ length: 1_000 }, (_, index) =>
    createSession(index)
  );
  const store = new SessionStore(sessions);
  const startedAt = performance.now();
  const listed = store.listSessions();
  const counts = listed.reduce(
    (result, session) => {
      result[sessionTypeOf(session)] += 1;
      return result;
    },
    { development: 0, assistant: 0 },
  );
  const elapsedMs = performance.now() - startedAt;

  assert.deepEqual(counts, { development: 500, assistant: 500 });
  assert.equal(listed.length, 1_000);
  for (const session of listed.filter(
    (item) => sessionTypeOf(item) === "assistant",
  )) {
    assert.equal(session.workspacePath, "");
    assert.equal(
      Object.values(session).some((value) =>
        typeof value === "string" && value.includes("assistant-sessions")
      ),
      false,
    );
  }
  console.info(
    `[performance] 1000 mixed sessions list/classify: ${elapsedMs.toFixed(3)}ms`,
  );
});
