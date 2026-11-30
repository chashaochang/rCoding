import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import test from "node:test";
import type { NotificationOutboxEntry } from "./notification.js";
import type { ScheduleDefinition, ScheduleRun } from "./schedule.js";
import {
  MAX_ACTIVE_SCHEDULES,
  MAX_DUE_CANDIDATES,
  MAX_OUTBOX_ENTRIES,
  MAX_RUN_ENTRIES,
  MAX_SCHEDULE_PAGE_SIZE,
  ScheduleStore,
} from "./schedule-store.js";

const BASE_TIME = Date.parse("2026-08-23T00:00:00.000Z");
const QUERY_TIME = new Date("2026-08-24T00:00:00.000Z");
const WIDE_DURATION_LIMIT_MS = 2_000;

function timestamp(offsetSeconds: number): string {
  return new Date(BASE_TIME + offsetSeconds * 1_000).toISOString();
}

function schedule(index: number): ScheduleDefinition {
  const now = timestamp(index);
  return {
    id: `schedule-${index}`,
    version: 1,
    name: `定时任务 ${index}`,
    description: `满载性能样本 ${index}`,
    executionMode: "assistant",
    trigger: {
      type: "cron",
      expression: "0 8 * * *",
      timezone: "Asia/Shanghai",
    },
    prompt: "搜索并总结今天的重要新闻",
    notificationChannelIds: [],
    notifyOnFailure: true,
    notificationSummaryMaxChars: 800,
    status: "active",
    maxRuntimeSeconds: 900,
    maxHeartbeatWaitSeconds: 600,
    maxConsecutiveFailures: 3,
    consecutiveFailures: 0,
    nextRunAt: timestamp(index),
    createdAt: now,
    updatedAt: now,
  };
}

function run(index: number): ScheduleRun {
  const now = timestamp(index);
  return {
    id: `run-${index}`,
    scheduleId: `schedule-${index % MAX_ACTIVE_SCHEDULES}`,
    plannedAt: now,
    status: index % 5 === 0 ? "failed" : "succeeded",
    createdAt: now,
    updatedAt: now,
  };
}

function outbox(index: number): NotificationOutboxEntry {
  const now = timestamp(index);
  return {
    id: `outbox-${index}`,
    scheduleRunId: `run-${index % MAX_RUN_ENTRIES}`,
    scheduleId: `schedule-${index % MAX_ACTIVE_SCHEDULES}`,
    channelId: `channel-${index % 5}`,
    status: index % 3 === 0 ? "failed" : "queued",
    title: `通知 ${index}`,
    summary: "定时任务执行结果摘要",
    attemptCount: index % 3,
    nextAttemptAt: now,
    createdAt: now,
    updatedAt: now,
  };
}

function measure<T>(callback: () => T): { result: T; durationMs: number } {
  const startedAt = performance.now();
  const result = callback();
  return {
    result,
    durationMs: performance.now() - startedAt,
  };
}

test("满载定时任务数据仍保持有界查询与分页", (context) => {
  const schedules = Array.from(
    { length: MAX_ACTIVE_SCHEDULES },
    (_, index) => schedule(index),
  );
  const runs = Array.from(
    { length: MAX_RUN_ENTRIES },
    (_, index) => run(index),
  );
  const outboxEntries = Array.from(
    { length: MAX_OUTBOX_ENTRIES },
    (_, index) => outbox(index),
  );

  const initialized = measure(() => new ScheduleStore({
    schedules,
    runs,
    outbox: outboxEntries,
  }));
  const store = initialized.result;
  const dueSchedules = measure(() =>
    store.listDueCandidates(QUERY_TIME, MAX_ACTIVE_SCHEDULES)
  );
  const schedulePage = measure(() => store.listSchedules({
    offset: 0,
    limit: MAX_ACTIVE_SCHEDULES,
    search: "定时任务",
  }));
  const runPage = measure(() => store.listRuns({
    offset: MAX_RUN_ENTRIES - MAX_SCHEDULE_PAGE_SIZE,
    limit: MAX_RUN_ENTRIES,
  }));
  const dueOutbox = measure(() =>
    store.listDueOutbox(QUERY_TIME, MAX_OUTBOX_ENTRIES)
  );
  const outboxPage = measure(() => store.listOutbox({
    offset: MAX_OUTBOX_ENTRIES - MAX_SCHEDULE_PAGE_SIZE,
    limit: MAX_OUTBOX_ENTRIES,
  }));
  const snapshot = measure(() => store.toSnapshot());

  assert.equal(dueSchedules.result.length, MAX_DUE_CANDIDATES);
  assert.equal(schedulePage.result.total, MAX_ACTIVE_SCHEDULES);
  assert.equal(schedulePage.result.items.length, MAX_SCHEDULE_PAGE_SIZE);
  assert.equal(runPage.result.total, MAX_RUN_ENTRIES);
  assert.equal(runPage.result.items.length, MAX_SCHEDULE_PAGE_SIZE);
  assert.equal(dueOutbox.result.length, MAX_SCHEDULE_PAGE_SIZE);
  assert.equal(outboxPage.result.total, MAX_OUTBOX_ENTRIES);
  assert.equal(outboxPage.result.items.length, MAX_SCHEDULE_PAGE_SIZE);
  assert.equal(snapshot.result.schedules.length, MAX_ACTIVE_SCHEDULES);
  assert.equal(snapshot.result.runs.length, MAX_RUN_ENTRIES);
  assert.equal(snapshot.result.outbox.length, MAX_OUTBOX_ENTRIES);

  const metrics = {
    initializeMs: initialized.durationMs,
    dueSchedulesMs: dueSchedules.durationMs,
    schedulePageMs: schedulePage.durationMs,
    runPageMs: runPage.durationMs,
    dueOutboxMs: dueOutbox.durationMs,
    outboxPageMs: outboxPage.durationMs,
    snapshotMs: snapshot.durationMs,
  };
  for (const [name, durationMs] of Object.entries(metrics)) {
    assert.ok(
      durationMs < WIDE_DURATION_LIMIT_MS,
      `${name} exceeded ${WIDE_DURATION_LIMIT_MS}ms: ${durationMs.toFixed(2)}ms`,
    );
  }
  context.diagnostic(`schedule-performance ${JSON.stringify(metrics)}`);
});
