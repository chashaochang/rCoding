import test from "node:test";
import assert from "node:assert/strict";
import {
  agentTimelineEntries,
  applyAgentTimelineMessage,
  createAgentTimelineState,
  mergeAgentTimelineEntries,
  mergeLatestAgentTimelinePage,
  prependAgentTimelinePage,
  resetAgentTimelinePage,
  stripAgentTimelineEntries,
} from "./console-assets/console-agent-timeline-state.js";

function item(sequence: number, text = `消息 ${sequence}`) {
  return {
    itemId: `message-${sequence}`,
    sessionId: "session-1",
    turnId: "turn-1",
    kind: "assistant-message",
    text,
    status: "streaming",
    createdAt: `2026-09-07T00:00:${String(sequence).padStart(2, "0")}.000Z`,
    updatedAt: `2026-09-07T00:00:${String(sequence).padStart(2, "0")}.000Z`,
    firstSequence: sequence,
    lastSequence: sequence,
  };
}

test("Console 时间线 reducer 按 itemId 原位更新同一条目", () => {
  const state = createAgentTimelineState();
  resetAgentTimelinePage(state, { items: [item(1)], latestSequence: 1 });
  const entry = agentTimelineEntries(state)[0];

  const result = applyAgentTimelineMessage(state, {
    type: "session-timeline",
    sessionId: "session-1",
    timestamp: "2026-09-07T00:00:02.000Z",
    payload: {
      sessionId: "session-1",
      sequence: 2,
      items: [{ ...item(1, "更新后"), lastSequence: 2 }],
    },
  });

  assert.deepEqual(result, { changed: true, created: 0, updated: 1 });
  assert.equal(agentTimelineEntries(state)[0], entry);
  assert.equal(entry.message.payload.items[0].text, "更新后");
  assert.deepEqual(state.order, ["message-1"]);
});

test("Console 时间线 reducer 刷新最新页时保留已加载旧页", () => {
  const state = createAgentTimelineState();
  resetAgentTimelinePage(state, { items: [item(1), item(2)] });
  mergeLatestAgentTimelinePage(state, {
    items: [{ ...item(2), text: "新状态" }, item(3)],
    latestSequence: 3,
  });

  assert.deepEqual(state.order, ["message-1", "message-2", "message-3"]);
  assert.equal(state.itemsById.get("message-2").text, "新状态");
});

test("Console 时间线 reducer 前插历史页且不重复已有条目", () => {
  const state = createAgentTimelineState();
  resetAgentTimelinePage(state, {
    items: [item(3), item(4)],
    hasMore: true,
    nextCursor: "cursor-3",
    snapshotSequence: 4,
    latestSequence: 4,
  });
  prependAgentTimelinePage(state, {
    items: [item(1), item(2), { ...item(3), text: "已更新" }],
    hasMore: false,
    snapshotSequence: 4,
    latestSequence: 5,
  });

  assert.deepEqual(state.order, ["message-1", "message-2", "message-3", "message-4"]);
  assert.equal(state.itemsById.get("message-3").text, "已更新");
  assert.equal(state.latestSequence, 5);
  assert.equal(state.hasMore, false);
});

test("Console 合并独立时间线时移除旧批次并按创建时间插入", () => {
  const state = createAgentTimelineState();
  resetAgentTimelinePage(state, { items: [item(2)] });
  const legacy = [
    { message: { type: "session-user-input", timestamp: "2026-09-07T00:00:01.000Z", payload: {} } },
    { message: { type: "session-timeline", timestamp: "2026-09-07T00:00:03.000Z", payload: { items: [] } } },
  ];

  assert.equal(stripAgentTimelineEntries(legacy).length, 1);
  assert.deepEqual(
    mergeAgentTimelineEntries(legacy, state).map((entry) => entry.message.type),
    ["session-user-input", "session-timeline"],
  );
});

test("Console 旧快照和乱序实时消息不能回退完成态", () => {
  const state = createAgentTimelineState();
  const completed = { ...item(1, "完整回答"), lastSequence: 3, status: "completed" };
  applyAgentTimelineMessage(state, { type: "session-timeline", payload: { sequence: 3, items: [completed] } });
  mergeLatestAgentTimelinePage(state, { items: [{ ...item(1, "部分"), lastSequence: 2 }], latestSequence: 2 });
  assert.equal(state.itemsById.get("message-1").text, "完整回答");
  const result = applyAgentTimelineMessage(state, { type: "session-timeline", payload: { sequence: 2, items: [item(1)] } });
  assert.equal(result.changed, false);
  assert.equal(state.itemsById.get("message-1").status, "completed");
});

test("Console 首屏快照保留请求期间到达的新条目和更新", () => {
  const state = createAgentTimelineState();
  applyAgentTimelineMessage(state, { type: "session-timeline", payload: { sequence: 4, items: [
    { ...item(1, "完成"), lastSequence: 3 }, item(4),
  ] } });
  resetAgentTimelinePage(state, { items: [item(1)], latestSequence: 2, snapshotSequence: 2 });
  assert.equal(state.itemsById.get("message-1").text, "完成");
  assert.ok(state.itemsById.has("message-4"));
});

test("Console 时间线缓存有界且翻历史保留旧侧", () => {
  const state = createAgentTimelineState({ maxItems: 3, maxBytes: 1024 * 1024 });
  resetAgentTimelinePage(state, { items: [item(3), item(4), item(5)] });
  prependAgentTimelinePage(state, { items: [item(1), item(2)] });
  assert.deepEqual(state.order, ["message-1", "message-2", "message-3"]);
  assert.equal(state.itemsById.size, 3);
  assert.equal(state.entriesById.size, 3);
  mergeLatestAgentTimelinePage(state, { items: [item(4), item(5)] });
  assert.deepEqual(state.order, ["message-3", "message-4", "message-5"]);
});

test("Console 历史模式前插时间线时不裁当前最新侧", () => {
  const state = createAgentTimelineState({ maxItems: 3, maxBytes: 1024 * 1024 });
  resetAgentTimelinePage(state, { items: [item(3), item(4), item(5)] });

  prependAgentTimelinePage(
    state,
    { items: [item(1), item(2)] },
    { preserveCurrentWindow: true },
  );

  assert.deepEqual(state.order, [
    "message-1",
    "message-2",
    "message-3",
    "message-4",
    "message-5",
  ]);
  assert.equal(state.itemsById.has("message-5"), true);
  assert.equal(state.trimmedLatest, false);
});

test("Console 字节预算淘汰条目但不截断单条回答", () => {
  const state = createAgentTimelineState({ maxItems: 100, maxBytes: 1000 });
  resetAgentTimelinePage(state, { items: [item(1, "a".repeat(800)), item(2, "b".repeat(800))] });
  assert.equal(state.itemsById.size, 1);
  assert.equal(state.itemsById.get("message-2").text, "b".repeat(800));
  assert.equal(state.hasMore, true);
  assert.equal(state.nextCursor, "before:2");
});

test("阅读旧历史时实时新消息追加到尾部且不裁当前窗口", () => {
  const state = createAgentTimelineState({ maxItems: 3 });
  resetAgentTimelinePage(state, { items: [item(1), item(2), item(3)], latestSequence: 3 });
  applyAgentTimelineMessage(state, { type: "session-timeline", payload: { sequence: 4, items: [item(4)] } }, { keepOlder: true });
  assert.deepEqual(state.order, ["message-1", "message-2", "message-3", "message-4"]);
  assert.equal(state.itemsById.has("message-4"), true);
  assert.equal(state.trimRevision, 0);
  assert.equal(state.trimmedLatest, false);
  resetAgentTimelinePage(state, { items: [item(2), item(3), item(4)], latestSequence: 4 });
  assert.deepEqual(state.order, ["message-2", "message-3", "message-4"]);
});

test("阅读旧历史时后台最新页保留历史游标并追加新尾部", () => {
  const state = createAgentTimelineState({ maxItems: 3 });
  resetAgentTimelinePage(state, {
    items: [item(1), item(2), item(3)],
    hasMore: true,
    nextCursor: "before:1",
    latestSequence: 3,
  });

  mergeLatestAgentTimelinePage(
    state,
    {
      items: [{ ...item(2), text: "已更新" }, item(4)],
      hasMore: false,
      nextCursor: "",
      latestSequence: 4,
    },
    { keepOlder: true },
  );

  assert.deepEqual(state.order, ["message-1", "message-2", "message-3", "message-4"]);
  assert.equal(state.itemsById.get("message-2").text, "已更新");
  assert.equal(state.itemsById.has("message-4"), true);
  assert.equal(state.hasMore, true);
  assert.equal(state.nextCursor, "before:1");
  assert.equal(state.latestSequence, 4);
  assert.equal(state.trimRevision, 0);
  assert.equal(state.trimmedLatest, false);
});
