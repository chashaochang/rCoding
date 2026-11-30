import test from "node:test";
import assert from "node:assert/strict";
import { AgentTimelineSessionService } from "./agent-timeline-session-service.js";
import type { AgentTimelineUpdate } from "./agent-timeline-stream.js";

test("运行投影按全局会话预算淘汰，重新进入时恢复序号", () => {
  const service = new AgentTimelineSessionService(() => {}, {}, undefined, {
    maxSessions: 2, loadItem: () => undefined, loadSnapshot: () => ({ items: [], sequence: 10 }),
  });
  for (let n = 0; n < 20; n++) {
    service.hydrate(`s-${n}`, [], 10);
    assert.ok(service.stats().cachedSessions <= 2);
  }
  assert.equal(service.sequence("s-0"), 0);
  service.hydrate("s-0", [], 10);
  assert.equal(service.sequence("s-0"), 10);
  service.dispose();
  assert.equal(service.stats().cachedSessions, 0);
});

test("时间线会话服务投影统一事件并输出物化条目", () => {
  const batches: string[][] = [];
  const service = new AgentTimelineSessionService((updates) => {
    batches.push(updates.map((update) => update.item.itemId));
  });

  const result = service.accept({
    type: "timeline",
    eventId: "event-1",
    sessionId: "session-1",
    turnId: "turn-1",
    occurredAt: "2026-09-07T00:00:00.000Z",
    mutation: {
      itemId: "notice-1",
      operation: "create",
      item: {
        itemId: "notice-1",
        sessionId: "session-1",
        turnId: "turn-1",
        kind: "notification",
        level: "info",
        message: "已完成",
        createdAt: "2026-09-07T00:00:00.000Z",
        updatedAt: "2026-09-07T00:00:00.000Z",
      },
    },
  });

  assert.equal(result.accepted, true);
  assert.deepEqual(batches, [["notice-1"]]);
  assert.equal(service.latest("session-1", 10)[0]?.lastSequence, 1);
  service.delete("session-1");
  assert.deepEqual(service.latest("session-1", 10), []);
  service.dispose();
});

test("时间线会话服务支持从历史物化项恢复", () => {
  const service = new AgentTimelineSessionService(() => {});
  service.hydrate("session-1", [{
    itemId: "message-1",
    sessionId: "session-1",
    turnId: "turn-1",
    kind: "assistant-message",
    text: "历史",
    status: "completed",
    createdAt: "2026-09-07T00:00:00.000Z",
    updatedAt: "2026-09-07T00:00:01.000Z",
    firstSequence: 1,
    lastSequence: 8,
  }], 8);

  assert.equal(service.sequence("session-1"), 8);
  assert.equal(service.latest("session-1", 1)[0]?.text, "历史");
  service.dispose();
});

test("时间线会话服务可按 itemId 查询内存和持久化物化条目", () => {
  const persisted = {
    itemId: "message-persisted",
    sessionId: "session-1",
    turnId: "turn-1",
    kind: "assistant-message" as const,
    text: "持久化历史",
    status: "completed" as const,
    createdAt: "2026-09-07T00:00:00.000Z",
    updatedAt: "2026-09-07T00:00:01.000Z",
    firstSequence: 1,
    lastSequence: 2,
  };
  const service = new AgentTimelineSessionService(() => {}, {}, undefined, {
    loadItem: (_sessionId, itemId) =>
      itemId === persisted.itemId ? persisted : undefined,
    loadSnapshot: () => ({ items: [], sequence: 0 }),
  });
  service.hydrate("session-1", [{
    ...persisted,
    itemId: "message-memory",
    text: "内存历史",
  }], 2);

  assert.equal(service.find("session-1", "message-memory")?.text, "内存历史");
  assert.equal(service.find("session-1", "message-persisted")?.text, "持久化历史");
  assert.equal(service.find("session-1", "missing"), undefined);
  service.dispose();
});

test("时间线会话服务在广播前应用大内容转换", () => {
  const emitted: AgentTimelineUpdate[][] = [];
  const service = new AgentTimelineSessionService(
    (updates) => emitted.push(updates),
    {},
    (_event, item) => ({ ...item, text: "已外置" } as typeof item),
  );

  const result = service.accept({
    type: "timeline",
    eventId: "event-transform",
    sessionId: "session-1",
    turnId: "turn-transform",
    occurredAt: "2026-09-07T00:00:00.000Z",
    mutation: {
      itemId: "message-transform",
      operation: "create",
      item: {
        itemId: "message-transform",
        sessionId: "session-1",
        turnId: "turn-transform",
        kind: "assistant-message",
        text: "超长正文",
        status: "streaming",
        createdAt: "2026-09-07T00:00:00.000Z",
        updatedAt: "2026-09-07T00:00:00.000Z",
      },
    },
  });

  assert.equal(result.item?.text, "已外置");
  assert.equal(emitted[0]?.[0]?.item.text, "已外置");
  assert.equal(service.latest("session-1", 1)[0]?.text, "已外置");
  service.dispose();
});
