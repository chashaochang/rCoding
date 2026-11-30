import test from "node:test";
import assert from "node:assert/strict";
import type { TimelineItem } from "./agent-runtime-event.js";
import {
  buildSessionTimelinePage,
  SessionTimelineCursorError,
} from "./session-timeline-page.js";

function item(sequence: number): TimelineItem {
  return {
    itemId: `message-${sequence}`,
    sessionId: "session-1",
    turnId: `turn-${sequence}`,
    kind: "assistant-message",
    text: `消息 ${sequence}`,
    status: "completed",
    createdAt: `2026-09-07T00:00:${String(sequence).padStart(2, "0")}.000Z`,
    updatedAt: `2026-09-07T00:00:${String(sequence).padStart(2, "0")}.000Z`,
    firstSequence: sequence,
    lastSequence: sequence,
  };
}

test("字节预算提前结束的短页仍能加载更早历史", () => {
  const page = buildSessionTimelinePage({
    sessionId: "session-1", secret: "test", limit: 100, latestSequence: 10,
    beforeSequence: 8,
    loadLatest: () => { throw new Error("不应读取最新页"); },
    loadBefore: (before) => { assert.equal(before, 8); return [item(6), item(7)]; },
    hasEarlier: (before) => before > 1,
  });
  assert.equal(page.hasMore, true);
  assert.ok(page.nextCursor);
  assert.equal(page.items.length, 2);
});

test("时间线首页按物化项数量分页并生成稳定游标", () => {
  const items = Array.from({ length: 6 }, (_, index) => item(index + 1));
  const first = buildSessionTimelinePage({
    sessionId: "session-1",
    secret: "test-secret",
    limit: 2,
    latestSequence: 6,
    loadLatest: (limit) => items.slice(-limit),
    loadBefore: (before, limit) => items.filter(
      (entry) => entry.firstSequence < before,
    ).slice(-limit),
  });
  assert.deepEqual(first.items.map((entry) => entry.itemId), ["message-5", "message-6"]);
  assert.equal(first.hasMore, true);
  assert.ok(first.nextCursor);
  assert.equal(first.snapshotSequence, 6);

  const second = buildSessionTimelinePage({
    sessionId: "session-1",
    secret: "test-secret",
    limit: 2,
    cursor: first.nextCursor,
    latestSequence: 8,
    loadLatest: (limit) => [...items, item(7), item(8)].slice(-limit),
    loadBefore: (before, limit) => [...items, item(7), item(8)].filter(
      (entry) => entry.firstSequence < before,
    ).slice(-limit),
  });
  assert.deepEqual(second.items.map((entry) => entry.itemId), ["message-3", "message-4"]);
  assert.equal(second.snapshotSequence, 6);
  assert.equal(second.latestSequence, 8);
});

test("时间线游标重复读取稳定且不能跨会话或篡改", () => {
  const items = Array.from({ length: 4 }, (_, index) => item(index + 1));
  const first = buildSessionTimelinePage({
    sessionId: "session-1",
    secret: "test-secret",
    limit: 2,
    latestSequence: 4,
    loadLatest: (limit) => items.slice(-limit),
    loadBefore: (before, limit) => items.filter(
      (entry) => entry.firstSequence < before,
    ).slice(-limit),
  });
  const read = () => buildSessionTimelinePage({
    sessionId: "session-1",
    secret: "test-secret",
    limit: 2,
    cursor: first.nextCursor,
    latestSequence: 4,
    loadLatest: (limit) => items.slice(-limit),
    loadBefore: (before, limit) => items.filter(
      (entry) => entry.firstSequence < before,
    ).slice(-limit),
  });
  assert.deepEqual(read(), read());

  assert.throws(
    () => buildSessionTimelinePage({
      sessionId: "session-2",
      secret: "test-secret",
      limit: 2,
      cursor: first.nextCursor,
      latestSequence: 4,
      loadLatest: () => [],
      loadBefore: () => [],
    }),
    SessionTimelineCursorError,
  );
  const tampered = `${first.nextCursor?.slice(0, -1)}x`;
  assert.throws(
    () => buildSessionTimelinePage({
      sessionId: "session-1",
      secret: "test-secret",
      cursor: tampered,
      latestSequence: 4,
      loadLatest: () => [],
      loadBefore: () => [],
    }),
    SessionTimelineCursorError,
  );
});

test("时间线分页限制单页最多 200 个物化项", () => {
  let requestedLimit = 0;
  const page = buildSessionTimelinePage({
    sessionId: "session-1",
    secret: "test-secret",
    limit: 10_000,
    latestSequence: 0,
    loadLatest: (limit) => {
      requestedLimit = limit;
      return [];
    },
    loadBefore: () => [],
  });
  assert.equal(requestedLimit, 201);
  assert.equal(page.limit, 200);
});
