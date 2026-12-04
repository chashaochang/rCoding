import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { TimelineItem } from "./agent-runtime-event.js";
import { createTimelineSegmentRecord } from "./agent-timeline-segment-format.js";
import {
  appendTimelineSegmentBatch,
  materializeTimelineSegmentItem,
  readTimelineSegmentIndex,
  scanTimelineSegment,
  timelineSegmentFile,
  writeTimelineSegmentIndex,
} from "./agent-timeline-segment-storage.js";

function item(text: string, sequence: number): TimelineItem {
  return {
    itemId: "message-1",
    sessionId: "session-1",
    turnId: "turn-1",
    kind: "assistant-message",
    text,
    status: "streaming",
    createdAt: "2026-09-07T00:00:00.000Z",
    updatedAt: `2026-09-07T00:00:0${sequence}.000Z`,
    firstSequence: 1,
    lastSequence: sequence,
  };
}

test("分段扫描忽略异常尾部并按 offset 恢复物化条目", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-segment-storage-"));
  try {
    const first = item("开头", 1);
    const second = item("开头继续", 2);
    const records = [
      createTimelineSegmentRecord(undefined, first, 1, 1, false),
      createTimelineSegmentRecord(first, second, 2, 1, false),
    ];
    await appendTimelineSegmentBatch(directory, 1, records.map((record) => JSON.stringify(record)), true);
    await fs.appendFile(timelineSegmentFile(directory, 1), "{\"broken\"", "utf8");

    const index = scanTimelineSegment(directory, "session-1", 1);
    assert.equal(index.items.length, 1);
    assert.equal(index.lastSequence, 2);
    assert.ok(index.bytes < (await fs.stat(timelineSegmentFile(directory, 1))).size);
    assert.equal(materializeTimelineSegmentItem(directory, index.items[0]!).item?.text, "开头继续");

    await writeTimelineSegmentIndex(directory, index);
    assert.deepEqual(readTimelineSegmentIndex(directory, "session-1", 1), { ...index, closed: true });
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("每个分段第一条 mutation 必须有同段 snapshot", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-segment-base-"));
  try {
    const previous = item("开头", 1);
    const mutation = createTimelineSegmentRecord(previous, item("开头继续", 2), 2, 1, false);
    await appendTimelineSegmentBatch(directory, 2, [JSON.stringify(mutation)], false);
    assert.throws(() => scanTimelineSegment(directory, "session-1", 2), /mutation_base_missing/);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});
