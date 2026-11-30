import assert from "node:assert/strict";
import test from "node:test";
import type {
  NotificationChannel,
  NotificationOutboxEntry,
} from "./notification.js";
import type {
  ScheduleDefinition,
  ScheduleDraft,
  ScheduleRun,
} from "./schedule.js";
import {
  MAX_ACTIVE_SCHEDULES,
  MAX_OUTBOX_ENTRIES,
  MAX_RUN_ENTRIES,
  ScheduleStore,
} from "./schedule-store.js";

const NOW = "2026-08-23T00:00:00.000Z";

function schedule(
  id: string,
  overrides: Partial<ScheduleDefinition> = {},
): ScheduleDefinition {
  return {
    id,
    version: 1,
    name: `任务 ${id}`,
    description: "",
    executionMode: "assistant",
    trigger: {
      type: "cron",
      expression: "0 8 * * *",
      timezone: "Asia/Shanghai",
    },
    prompt: "搜索新闻",
    notificationChannelIds: [],
    notifyOnFailure: true,
    notificationSummaryMaxChars: 800,
    status: "active",
    maxRuntimeSeconds: 900,
    maxHeartbeatWaitSeconds: 600,
    maxConsecutiveFailures: 3,
    consecutiveFailures: 0,
    nextRunAt: "2026-08-24T00:00:00.000Z",
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function run(id: string, scheduleId = "schedule-1"): ScheduleRun {
  return {
    id,
    scheduleId,
    plannedAt: `2026-08-23T00:${id.padStart(2, "0")}:00.000Z`,
    status: "queued",
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function outbox(id: string): NotificationOutboxEntry {
  return {
    id,
    scheduleRunId: `run-${id}`,
    scheduleId: "schedule-1",
    channelId: "channel-1",
    status: "queued",
    title: "任务完成",
    summary: "摘要",
    attemptCount: 0,
    nextAttemptAt: NOW,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

test("任务更新使用版本号防止旧状态覆盖", () => {
  const store = new ScheduleStore({ schedules: [schedule("schedule-1")] });

  const updated = store.updateSchedule("schedule-1", 1, (current) => ({
    ...current,
    name: "新名称",
  }));

  assert.equal(updated.version, 2);
  assert.equal(updated.name, "新名称");
  assert.throws(
    () => store.updateSchedule("schedule-1", 1, (current) => current),
    /schedule_version_conflict/,
  );
});

test("删除任务保留运行审计并清理未投递 Outbox", () => {
  const definition = schedule("schedule-1");
  const store = new ScheduleStore({ schedules: [definition] });
  const run = store.createRun({
    scheduleId: definition.id,
    plannedAt: NOW,
    now: NOW,
  });
  store.enqueueNotification({
    scheduleRunId: run.id,
    scheduleId: definition.id,
    channelId: "channel-1",
    title: "待发送",
    summary: "摘要",
    now: NOW,
  });

  store.deleteSchedule(definition.id, definition.version);

  assert.equal(store.getSchedule(definition.id), undefined);
  assert.equal(store.listRuns({ scheduleId: definition.id }).total, 1);
  assert.equal(store.listOutbox().total, 0);
});

test("同一计划点只创建一条运行记录", () => {
  const store = new ScheduleStore({ schedules: [schedule("schedule-1")] });

  const first = store.createRun({
    scheduleId: "schedule-1",
    plannedAt: "2026-08-24T00:00:00.000Z",
    now: NOW,
  });
  const second = store.createRun({
    scheduleId: "schedule-1",
    plannedAt: "2026-08-24T00:00:00.000Z",
    now: NOW,
  });

  assert.equal(first.id, second.id);
  assert.equal(store.listRuns({ limit: 100 }).items.length, 1);
});

test("同一运行和渠道只进入一次 Outbox", () => {
  const store = new ScheduleStore();
  const first = store.enqueueNotification({
    scheduleRunId: "run-1",
    scheduleId: "schedule-1",
    channelId: "channel-1",
    title: "任务完成",
    summary: "摘要",
    now: NOW,
  });
  const second = store.enqueueNotification({
    scheduleRunId: "run-1",
    scheduleId: "schedule-1",
    channelId: "channel-1",
    title: "重复消息",
    summary: "不会覆盖",
    now: NOW,
  });

  assert.equal(first.id, second.id);
  assert.equal(first.title, "任务完成");
  assert.equal(store.listOutbox({ limit: 100 }).items.length, 1);
});

test("候选任务和列表分页均有上限", () => {
  const schedules = Array.from({ length: 150 }, (_, index) =>
    schedule(`schedule-${index}`, {
      nextRunAt: new Date(Date.parse(NOW) + index * 1_000).toISOString(),
    })
  );
  const store = new ScheduleStore({ schedules });

  assert.equal(
    store.listDueCandidates(new Date("2026-08-24T00:00:00.000Z"), 500).length,
    100,
  );
  const page = store.listSchedules({ limit: 500, offset: 100 });
  assert.equal(page.items.length, 50);
  assert.equal(page.total, 150);
});

test("活动任务数量达到边界后拒绝继续创建", () => {
  const store = new ScheduleStore({
    schedules: Array.from({ length: MAX_ACTIVE_SCHEDULES }, (_, index) =>
      schedule(`schedule-${index}`)
    ),
  });

  assert.throws(
    () => store.createSchedule(schedule("overflow")),
    /schedule_active_limit_exceeded/,
  );
});

test("运行与 Outbox Snapshot 只保留最新有界记录", () => {
  const store = new ScheduleStore({
    runs: Array.from({ length: MAX_RUN_ENTRIES + 3 }, (_, index) =>
      run(String(index))
    ),
    outbox: Array.from({ length: MAX_OUTBOX_ENTRIES + 3 }, (_, index) =>
      outbox(String(index))
    ),
  });
  const snapshot = store.toSnapshot();

  assert.equal(snapshot.runs.length, MAX_RUN_ENTRIES);
  assert.equal(snapshot.outbox.length, MAX_OUTBOX_ENTRIES);
  assert.equal(snapshot.runs.at(-1)?.id, String(MAX_RUN_ENTRIES + 2));
  assert.equal(snapshot.outbox.at(-1)?.id, String(MAX_OUTBOX_ENTRIES + 2));
});

test("草稿和通知渠道按独立集合保存", () => {
  const draft: ScheduleDraft = {
    id: "draft-1",
    operation: "create",
    sourceSessionId: "session-1",
    status: "pending",
    confirmationTokenHash: "hash",
    createdAt: NOW,
    expiresAt: "2026-08-23T00:30:00.000Z",
  };
  const channel: NotificationChannel = {
    id: "channel-1",
    type: "ilink",
    name: "微信通知",
    enabled: true,
    status: "connected",
    token: "secret",
    createdAt: NOW,
    updatedAt: NOW,
  };
  const store = new ScheduleStore({ drafts: [draft], channels: [channel] });

  assert.equal(store.getDraft("draft-1")?.status, "pending");
  assert.equal(store.getChannel("channel-1")?.type, "ilink");
});
