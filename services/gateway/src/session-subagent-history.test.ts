import assert from "node:assert/strict";
import test from "node:test";
import type { ServerMessage } from "./protocol.js";
import {
  SessionSubagentHistoryStore,
  sessionSubagentHistoryStorageKey,
} from "./session-subagent-history.js";

function output(index: number, chunk = `子输出 ${index}`): ServerMessage {
  return {
    type: "session-output",
    sessionId: "parent-session",
    timestamp: `2026-08-02T00:${String(index % 60).padStart(2, "0")}:${String(
      Math.floor(index / 60) % 60,
    ).padStart(2, "0")}.${String(index).padStart(3, "0").slice(-3)}Z`,
    payload: {
      sessionId: "parent-session",
      stream: "event",
      chunk,
      format: "jsonl",
      eventType: "item/agentMessage/delta",
      jsonPayload: { delta: chunk },
    },
  };
}

test("子 Agent 历史使用稳定编码键并隔离父子线程", () => {
  assert.equal(
    sessionSubagentHistoryStorageKey("parent/a", "child/../b"),
    "subagent:parent%2Fa:child%2F..%2Fb",
  );
  assert.notEqual(
    sessionSubagentHistoryStorageKey("parent", "child-a"),
    sessionSubagentHistoryStorageKey("parent", "child-b"),
  );
});

test("子 Agent 历史按 500 条限制内存窗口", () => {
  const store = new SessionSubagentHistoryStore();
  for (let index = 0; index < 620; index += 1) {
    store.append("parent-session", "child-thread", output(index));
  }

  const entries = store.listRecentEntries(
    "parent-session",
    "child-thread",
    1_000,
  );
  assert.equal(entries.length, 500);
  assert.equal(entries.at(-1)?.message.payload.chunk, "子输出 619");
});

test("子 Agent 历史按 2 MiB 限制大输出内存窗口", () => {
  const store = new SessionSubagentHistoryStore();
  const largeChunk = "x".repeat(600_000);
  for (let index = 0; index < 8; index += 1) {
    store.append("parent-session", "child-thread", output(index, largeChunk));
  }

  const entries = store.listRecentEntries(
    "parent-session",
    "child-thread",
    100,
  );
  assert.ok(entries.length > 0);
  assert.ok(entries.length < 8);
});

test("子 Agent 历史复用持久化分页并按父会话删除", () => {
  const appended: string[] = [];
  const deleted: string[] = [];
  const persisted = [output(1), output(2)].map((message) => ({ message }));
  const store = new SessionSubagentHistoryStore({
    loadRecentEntries: (storageKey) => {
      assert.equal(
        storageKey,
        sessionSubagentHistoryStorageKey("parent-session", "child-thread"),
      );
      return persisted;
    },
    onAppend: (storageKey) => appended.push(storageKey),
    onDelete: (storageKey) => deleted.push(storageKey),
  });

  store.append("parent-session", "child-thread", output(3));
  const entries = store.listRecentEntries(
    "parent-session",
    "child-thread",
    10,
  );
  assert.equal(entries.length, 3);
  assert.equal(appended.length, 1);

  store.deleteSession("parent-session");
  assert.deepEqual(deleted, [
    sessionSubagentHistoryStorageKey("parent-session", "child-thread"),
  ]);
});
