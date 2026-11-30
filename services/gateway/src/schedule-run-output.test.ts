import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { finalAnswerForScheduleRun, scheduleRunOutput } from "./schedule-run-output.js";
import { ScheduleRunOutputStore } from "./schedule-run-output-store.js";
import type { ScheduleRun } from "./schedule.js";
import type { SessionTimelineEntry } from "./session-history.js";
const START = "2026-10-20T06:00:00.000Z";
const run: ScheduleRun = { id: "run-1", scheduleId: "task", status: "succeeded", sessionId: "session",
  executionTurnId: "turn-1", sessionStartedAt: START, plannedAt: START, createdAt: START, updatedAt: START,
  finishedAt: "2026-10-20T06:05:00.000Z", resultSummary: "结果摘要" };
function answer(turnId: string | undefined, text: string, timestamp = START): SessionTimelineEntry {
  return { message: { type: "session-output", sessionId: "session", timestamp, payload: { sessionId: "session", stream: "event",
    eventType: "item/completed", jsonPayload: { turnId, item: { type: "agentMessage", phase: "final_answer", text } } } } };
}

test("每次结果只读取对应轮次，旧记录使用执行时间边界", () => {
  const events = [answer("old-turn", "其他轮次"), answer("turn-1", "本次正文"), answer("later-turn", "后来对话")];
  assert.equal(finalAnswerForScheduleRun(run, events), "本次正文");
  assert.equal(finalAnswerForScheduleRun(run, [events[0]!, events[2]!]), undefined);
  assert.equal(finalAnswerForScheduleRun({ ...run, executionTurnId: undefined }, [
    answer(undefined, "之前", "2026-10-20T05:59:59Z"), answer(undefined, "历史正文"), answer(undefined, "之后", "2026-10-20T06:06:00Z"),
  ]), "历史正文");
});

test("结果单独持久化，Unicode/空白保留、长度有界，运行清理只移除所属快照", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "schedule-output-"));
  try {
    const store = new ScheduleRunOutputStore(directory);
    const content = "  第一段\n\n  - 保留空格🙂\n";
    store.save(run.id, content);
    const restored = new ScheduleRunOutputStore(directory);
    assert.equal(restored.read(run.id)?.content, content);
    assert.equal(restored.read(run.id)?.truncated, false);
    assert.equal(fs.statSync(path.join(directory, "run-1.json")).mode & 0o777, 0o600);
    store.save("run-2", "🙂你好\n".repeat(20_000));
    const long = store.read("run-2")!;
    assert.equal(long.truncated, true);
    assert.ok(Buffer.byteLength(long.content) <= 65_536);
    assert.doesNotMatch(long.content, /�/);
    fs.writeFileSync(path.join(directory, "keep.txt"), "unrelated");
    store.retain(["run-2"]);
    assert.equal(store.read(run.id), undefined);
    assert.equal(fs.readFileSync(path.join(directory, "keep.txt"), "utf8"), "unrelated");
    assert.throws(() => store.save("../escape", "x"), /invalid/);
    fs.writeFileSync(path.join(directory, "broken.json"), "{");
    assert.equal(restored.read("broken"), undefined);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test("结果来源和修订号明确区分全文、摘要及尚无输出", () => {
  const full = scheduleRunOutput(run, { content: "完整正文", truncated: false });
  assert.equal(full.source, "output");
  assert.equal(full.content, "完整正文");
  assert.equal(scheduleRunOutput(run).source, "summary");
  assert.equal(scheduleRunOutput({ ...run, status: "running" }).source, "pending");
  assert.equal(scheduleRunOutput({ ...run, resultSummary: undefined }).source, "empty");
  const noOutput = scheduleRunOutput({ ...run, resultSource: "status", resultSummary: "任务已完成。" });
  assert.equal(noOutput.source, "empty");
  assert.equal(noOutput.content, "");
  const unchanged = scheduleRunOutput(run, { content: "完整正文", truncated: false }, full.revision);
  assert.equal(unchanged.unchanged, true);
  assert.equal(unchanged.content, undefined);
});

test("历史运行从结束时间回读，保存后会话清理也无需再次读取", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "schedule-output-history-"));
  try {
    const store = new ScheduleRunOutputStore(directory);
    let reads = 0;
    const output = store.resolve(run, (id, limit, before) => {
      reads++;
      assert.equal(id, run.sessionId); assert.equal(limit, 200);
      assert.equal(before, "2026-10-20T06:05:00.001Z");
      return [answer("turn-1", "很久以前的本次结果")];
    });
    assert.equal(output?.content, "很久以前的本次结果");
    const restored = new ScheduleRunOutputStore(directory);
    assert.equal(restored.resolve(run, () => { reads++; return []; })?.content, output?.content);
    assert.equal(reads, 1);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});
