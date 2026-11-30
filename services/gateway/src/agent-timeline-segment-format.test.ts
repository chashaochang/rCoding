import test from "node:test";
import assert from "node:assert/strict";
import type { TimelineItem } from "./agent-runtime-event.js";
import {
  applyTimelineSegmentRecord,
  createTimelineSegmentRecord,
} from "./agent-timeline-segment-format.js";

function item(text: string, sequence: number, status: "streaming" | "completed" = "streaming"): TimelineItem {
  return {
    itemId: "message-1",
    sessionId: "session-1",
    turnId: "turn-1",
    kind: "assistant-message",
    text,
    status,
    createdAt: "2026-09-07T00:00:00.000Z",
    updatedAt: `2026-09-07T00:00:0${sequence}.000Z`,
    firstSequence: 1,
    lastSequence: sequence,
  };
}

test("首次写入和完成态使用完整快照", () => {
  const created = createTimelineSegmentRecord(undefined, item("开始", 1), 1, 1, false);
  const completed = createTimelineSegmentRecord(item("开始", 1), item("开始完成", 2, "completed"), 2, 1, true);
  assert.equal(created.type, "snapshot");
  assert.equal(completed.type, "snapshot");
  assert.equal(applyTimelineSegmentRecord(undefined, created)?.text, "开始");
  assert.equal(applyTimelineSegmentRecord(item("开始", 1), completed)?.status, "completed");
});

test("持续增长正文只记录新增后缀", () => {
  const previous = item("已经输出", 1);
  const next = item("已经输出新的内容", 2);
  const record = createTimelineSegmentRecord(previous, next, 2, 1, false);
  assert.equal(record.type, "mutation");
  if (record.type !== "mutation") return;
  assert.deepEqual(record.appends, { "/text": "新的内容" });
  assert.equal(record.sets?.["/updatedAt"], next.updatedAt);
  assert.equal(JSON.stringify(record).includes("已经输出新的内容"), false);
  assert.deepEqual(applyTimelineSegmentRecord(previous, record), next);
});

test("非后缀变化使用受控字段替换", () => {
  const previous = item("旧正文", 1);
  const next = item("完全改写", 2);
  const record = createTimelineSegmentRecord(previous, next, 2, 1, false);
  assert.equal(record.type, "mutation");
  if (record.type !== "mutation") return;
  assert.deepEqual(record.appends, undefined);
  assert.equal(record.sets?.["/text"], "完全改写");
  assert.deepEqual(applyTimelineSegmentRecord(previous, record), next);
});

test("旧 sequence 不覆盖较新的物化状态", () => {
  const current = item("新", 3);
  const stale = createTimelineSegmentRecord(item("旧", 1), item("更旧", 2), 2, 1, false);
  assert.equal(applyTimelineSegmentRecord(current, stale), current);
});

test("固定头部加滑动尾部的长预览只记录移出长度和新增内容", () => {
  const prefix = `${"头".repeat(4_000)}\n… 内容过长，已转存 …\n`;
  const previousTail = "旧尾部".repeat(4_000);
  const appended = "新增".repeat(80);
  const nextTail = `${previousTail}${appended}`.slice(appended.length);
  const previous = item(`${prefix}${previousTail}`, 1);
  const next = item(`${prefix}${nextTail}`, 2);
  const record = createTimelineSegmentRecord(previous, next, 2, 1, false);
  assert.equal(record.type, "mutation");
  if (record.type !== "mutation") return;
  assert.ok(record.slides?.["/text"]);
  assert.ok(Buffer.byteLength(JSON.stringify(record), "utf8") < Buffer.byteLength(next.text, "utf8") / 4);
  assert.deepEqual(applyTimelineSegmentRecord(previous, record), next);
});

test("可选字段清空会编码为 unset 而不是被 JSON 静默丢弃", () => {
  const previous = { ...item("正文", 1), providerMeta: { providerId: "openai" } };
  const next = { ...previous, providerMeta: undefined, lastSequence: 2 };
  const record = createTimelineSegmentRecord(previous, next, 2, 1, false);
  assert.equal(record.type, "mutation");
  if (record.type !== "mutation") return;
  assert.deepEqual(record.unsets, ["/providerMeta"]);
  const restored = applyTimelineSegmentRecord(previous, JSON.parse(JSON.stringify(record)));
  assert.equal(restored?.providerMeta, undefined);
  assert.equal(Object.hasOwn(restored ?? {}, "providerMeta"), false);
});
