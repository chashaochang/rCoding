import test from "node:test";
import assert from "node:assert/strict";
import {
  AgentTimelineProjector,
} from "./agent-timeline-projector.js";
import type {
  AgentRuntimeEvent,
  TimelineMutation,
} from "./agent-runtime-event.js";

function event(
  eventId: string,
  mutation: TimelineMutation,
): AgentRuntimeEvent {
  return {
    type: "timeline",
    eventId,
    sessionId: "session-1",
    turnId: "turn-1",
    occurredAt: "2026-09-07T00:00:00.000Z",
    mutation,
  };
}

test("时间线投影按 itemId 追加并保留 sequence 范围", () => {
  const projector = new AgentTimelineProjector();
  const created = projector.apply(event("event-1", {
    itemId: "message-1",
    operation: "create",
    item: {
      itemId: "message-1",
      sessionId: "session-1",
      turnId: "turn-1",
      kind: "assistant-message",
      text: "",
      status: "streaming",
      createdAt: "2026-09-07T00:00:00.000Z",
      updatedAt: "2026-09-07T00:00:00.000Z",
    },
  }));
  const appended = projector.apply(event("event-2", {
    itemId: "message-1",
    operation: "append",
    field: "text",
    delta: "你好",
  }));
  const completed = projector.apply(event("event-3", {
    itemId: "message-1",
    operation: "complete",
    patch: {
      kind: "assistant-message",
      text: "你好，世界",
      status: "completed",
      updatedAt: "2026-09-07T00:00:01.000Z",
    },
  }));

  assert.equal(created.sequence, 1);
  assert.equal(appended.sequence, 2);
  assert.equal(completed.sequence, 3);
  assert.deepEqual(projector.get("message-1"), {
    itemId: "message-1",
    sessionId: "session-1",
    turnId: "turn-1",
    kind: "assistant-message",
    text: "你好，世界",
    status: "completed",
    createdAt: "2026-09-07T00:00:00.000Z",
    updatedAt: "2026-09-07T00:00:01.000Z",
    firstSequence: 1,
    lastSequence: 3,
  });
});

test("时间线投影忽略重复 eventId 和缺失创建的追加", () => {
  const projector = new AgentTimelineProjector();
  const createEvent = event("event-1", {
    itemId: "message-1",
    operation: "create",
    item: {
      itemId: "message-1",
      sessionId: "session-1",
      turnId: "turn-1",
      kind: "assistant-message",
      text: "初始",
      status: "streaming",
      createdAt: "2026-09-07T00:00:00.000Z",
      updatedAt: "2026-09-07T00:00:00.000Z",
    },
  });

  assert.equal(projector.apply(createEvent).accepted, true);
  assert.equal(projector.apply(createEvent).duplicate, true);
  const orphan = projector.apply(event("event-2", {
    itemId: "missing",
    operation: "append",
    field: "text",
    delta: "不会写入",
  }));

  assert.equal(orphan.accepted, false);
  assert.equal(orphan.reason, "timeline_item_not_found");
  assert.equal(projector.sequence, 1);
});

test("时间线投影拒绝把不兼容字段追加到错误条目类型", () => {
  const projector = new AgentTimelineProjector();
  projector.apply(event("create-error", {
    itemId: "error-1",
    operation: "create",
    item: {
      itemId: "error-1",
      sessionId: "session-1",
      turnId: "turn-1",
      kind: "error",
      message: "失败",
      createdAt: "2026-09-07T00:00:00.000Z",
      updatedAt: "2026-09-07T00:00:00.000Z",
    },
  }));

  const result = projector.apply(event("append-error", {
    itemId: "error-1",
    operation: "append",
    field: "text",
    delta: "不兼容",
  }));

  assert.equal(result.accepted, false);
  assert.equal(result.reason, "timeline_append_field_mismatch");
  assert.equal(projector.sequence, 1);
});

test("时间线投影按首次 sequence 稳定分页而更新不改变位置", () => {
  const projector = new AgentTimelineProjector();
  for (let index = 1; index <= 3; index += 1) {
    projector.apply(event(`create-${index}`, {
      itemId: `message-${index}`,
      operation: "create",
      item: {
        itemId: `message-${index}`,
        sessionId: "session-1",
        turnId: "turn-1",
        kind: "assistant-message",
        text: `${index}`,
        status: "completed",
        createdAt: "2026-09-07T00:00:00.000Z",
        updatedAt: "2026-09-07T00:00:00.000Z",
      },
    }));
  }
  projector.apply(event("update-1", {
    itemId: "message-1",
    operation: "patch",
    patch: {
      kind: "assistant-message",
      text: "updated",
      updatedAt: "2026-09-07T00:00:01.000Z",
    },
  }));

  assert.deepEqual(projector.latest(2).map((item) => item.itemId), [
    "message-2",
    "message-3",
  ]);
  assert.deepEqual(projector.before(3, 2).map((item) => item.itemId), [
    "message-1",
    "message-2",
  ]);
});

test("时间线投影从持久化物化项恢复后继续递增 sequence", () => {
  const projector = new AgentTimelineProjector();
  projector.hydrate([
    {
      itemId: "message-1",
      sessionId: "session-1",
      turnId: "turn-1",
      kind: "assistant-message",
      text: "历史",
      status: "completed",
      createdAt: "2026-09-07T00:00:00.000Z",
      updatedAt: "2026-09-07T00:00:01.000Z",
      firstSequence: 3,
      lastSequence: 10,
    },
  ], 10);

  const result = projector.apply(event("event-11", {
    itemId: "message-2",
    operation: "create",
    item: {
      itemId: "message-2",
      sessionId: "session-1",
      turnId: "turn-2",
      kind: "assistant-message",
      text: "继续",
      status: "streaming",
      createdAt: "2026-09-07T00:00:02.000Z",
      updatedAt: "2026-09-07T00:00:02.000Z",
    },
  }));

  assert.equal(result.sequence, 11);
  assert.deepEqual(projector.snapshot().map((item) => item.itemId), [
    "message-1",
    "message-2",
  ]);
});
