import test from "node:test";
import assert from "node:assert/strict";
import {
  AgentTimelineStreamCoalescer,
  type AgentTimelineUpdate,
  type TimelineStreamScheduler,
} from "./agent-timeline-stream.js";
import type { TimelineItem } from "./agent-runtime-event.js";

class FakeScheduler implements TimelineStreamScheduler {
  nowMs = 0;
  private nextId = 1;
  private readonly timers = new Map<number, { at: number; callback: () => void }>();

  now(): number {
    return this.nowMs;
  }

  setTimeout(callback: () => void, delayMs: number): number {
    const id = this.nextId++;
    this.timers.set(id, { at: this.nowMs + delayMs, callback });
    return id;
  }

  clearTimeout(id: unknown): void {
    this.timers.delete(id as number);
  }

  advance(ms: number): void {
    this.nowMs += ms;
    for (const [id, timer] of [...this.timers.entries()]
      .filter(([, timer]) => timer.at <= this.nowMs)
      .sort((left, right) => left[1].at - right[1].at)) {
      this.timers.delete(id);
      timer.callback();
    }
  }
}

function item(
  itemId: string,
  sequence: number,
  status: "streaming" | "completed" = "streaming",
): TimelineItem {
  return {
    itemId,
    sessionId: "session-1",
    turnId: "turn-1",
    kind: "assistant-message",
    text: `text-${sequence}`,
    status,
    createdAt: "2026-09-07T00:00:00.000Z",
    updatedAt: "2026-09-07T00:00:00.000Z",
    firstSequence: 1,
    lastSequence: sequence,
  };
}

function update(sequence: number, timelineItem = item("message-1", sequence)): AgentTimelineUpdate {
  return {
    sessionId: timelineItem.sessionId,
    sequence,
    item: timelineItem,
  };
}

test("流式合并器首包立即发送并在 60ms 窗口只保留同条目最新状态", () => {
  const scheduler = new FakeScheduler();
  const emitted: AgentTimelineUpdate[][] = [];
  const stream = new AgentTimelineStreamCoalescer(
    (batch) => emitted.push(batch),
    { scheduler, windowMs: 60 },
  );

  stream.push(update(1));
  stream.push(update(2));
  stream.push(update(3));

  assert.deepEqual(emitted.map((batch) => batch.map((entry) => entry.sequence)), [[1]]);
  scheduler.advance(59);
  assert.equal(emitted.length, 1);
  scheduler.advance(1);
  assert.deepEqual(emitted.map((batch) => batch.map((entry) => entry.sequence)), [[1], [3]]);
});

test("工具或消息终态立即刷新待发送状态", () => {
  const scheduler = new FakeScheduler();
  const emitted: AgentTimelineUpdate[][] = [];
  const stream = new AgentTimelineStreamCoalescer(
    (batch) => emitted.push(batch),
    { scheduler, windowMs: 60 },
  );

  stream.push(update(1));
  stream.push(update(2));
  stream.push(update(3, item("message-1", 3, "completed")));

  assert.deepEqual(emitted.map((batch) => batch.map((entry) => entry.sequence)), [
    [1],
    [3],
  ]);
  scheduler.advance(60);
  assert.equal(emitted.length, 2);
});

test("不同 session 使用独立合并窗口", () => {
  const scheduler = new FakeScheduler();
  const emitted: AgentTimelineUpdate[][] = [];
  const stream = new AgentTimelineStreamCoalescer(
    (batch) => emitted.push(batch),
    { scheduler, windowMs: 60 },
  );
  const second = {
    ...item("message-2", 1),
    sessionId: "session-2",
  };

  stream.push(update(1));
  stream.push({ sessionId: "session-2", sequence: 1, item: second });

  assert.deepEqual(emitted.map((batch) => batch[0]?.sessionId), [
    "session-1",
    "session-2",
  ]);
});
