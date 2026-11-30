import test from "node:test";
import assert from "node:assert/strict";
import { SessionTurnLock } from "./session-turn-lock.js";

test("SessionTurnLock 同一会话只允许一个活动 turn", () => {
  const lock = new SessionTurnLock();

  const release = lock.tryAcquire("session-1");
  assert.equal(typeof release, "function");
  assert.equal(lock.isLocked("session-1"), true);
  assert.equal(lock.tryAcquire("session-1"), undefined);

  release?.();
  assert.equal(lock.isLocked("session-1"), false);
  assert.equal(typeof lock.tryAcquire("session-1"), "function");
});

test("SessionTurnLock 不同会话互不影响", () => {
  const lock = new SessionTurnLock();

  const releaseA = lock.tryAcquire("session-a");
  const releaseB = lock.tryAcquire("session-b");

  assert.equal(typeof releaseA, "function");
  assert.equal(typeof releaseB, "function");
  assert.equal(lock.isLocked("session-a"), true);
  assert.equal(lock.isLocked("session-b"), true);
  assert.deepEqual(lock.listLockedSessionIds().sort(), ["session-a", "session-b"]);
});
