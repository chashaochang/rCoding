import assert from "node:assert/strict";
import { test } from "node:test";
import { SessionStore } from "./session-store.js";
import type { RemoteSession } from "./session.js";

function session(id: string, title = id): RemoteSession {
  return {
    id,
    title,
    workspacePath: "/data/workspace",
    status: "completed",
    command: "codex",
    args: [],
    prompt: title,
    createdAt: "2026-08-26T00:00:00.000Z",
    lastUpdatedAt: "2026-08-26T00:00:00.000Z",
  };
}

test("SessionStore 内存变更同步可见并向持久化层发送最新浅快照", () => {
  const snapshots: RemoteSession[][] = [];
  const store = new SessionStore([session("s1")], (items) => {
    snapshots.push(items);
  });

  store.saveSession(session("s2"));
  const updated = store.updateSession("s2", (existing) => ({
    ...existing,
    title: "updated",
  }));
  const deleted = store.deleteSession("s1");

  assert.equal(updated?.title, "updated");
  assert.equal(deleted, true);
  assert.deepEqual(store.listSessions().map((item) => item.id), ["s2"]);
  assert.deepEqual(
    snapshots.map((items) => items.map((item) => `${item.id}:${item.title}`)),
    [
      ["s1:s1", "s2:s2"],
      ["s1:s1", "s2:updated"],
      ["s2:updated"],
    ],
  );
});

test("SessionStore 批量更新只触发一次持久化通知", () => {
  const snapshots: RemoteSession[][] = [];
  const store = new SessionStore(
    [session("s1"), session("s2"), session("s3")],
    (items) => snapshots.push(items),
  );

  const updated = store.updateSessions((existing) => {
    if (existing.id === "s3") {
      return undefined;
    }
    return { ...existing, title: `${existing.title}-updated` };
  });

  assert.deepEqual(updated.map((item) => item.id), ["s1", "s2"]);
  assert.equal(snapshots.length, 1);
  assert.deepEqual(
    store.listSessions().map((item) => item.title),
    ["s1-updated", "s2-updated", "s3"],
  );

  const unchanged = store.updateSessions(() => undefined);
  assert.deepEqual(unchanged, []);
  assert.equal(snapshots.length, 1);
});
