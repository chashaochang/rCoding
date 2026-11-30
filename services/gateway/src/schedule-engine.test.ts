import assert from "node:assert/strict";
import test from "node:test";
import {
  ScheduleEngine,
  type ScheduleRunExecutor,
} from "./schedule-engine.js";
import { ScheduleStore } from "./schedule-store.js";
import type {
  ScheduleDefinition,
  ScheduleRun,
} from "./schedule.js";

const NOW = new Date("2026-08-23T00:00:00.000Z");

test("超过一页的新历史不能挡住较早的活动运行恢复", async () => {
  const store = new ScheduleStore({ schedules: [schedule("old")] });
  const old = store.createRun({ scheduleId: "old", plannedAt: NOW.toISOString() });
  store.updateRun(old.id, (r) => ({ ...r, status: "running" }));
  for (let i = 1; i <= 120; i++) {
    const history = store.createRun({ scheduleId: "old", plannedAt: new Date(NOW.getTime() + i * 1000).toISOString() });
    store.updateRun(history.id, (r) => ({ ...r, status: "succeeded" }));
  }
  const calls: string[] = [];
  const engine = new ScheduleEngine(store, { execute: async () => { throw new Error("not_called"); },
    recover: async (id) => { calls.push(id); return store.updateRun(id, (r) => ({ ...r, status: "succeeded" })); } },
    { setTimer: () => ({}) as NodeJS.Timeout, clearTimer: () => {} });
  engine.start(); await engine.waitForIdle(); engine.stop();
  assert.deepEqual(calls, [old.id]);
});

test("同一 queued 运行重复派发不执行或统计两次", async () => {
  const store = new ScheduleStore({ schedules: [schedule("once")] });
  const run = store.createRun({ scheduleId: "once", plannedAt: NOW.toISOString() });
  let finish!: () => void; const done = new Promise<void>((r) => finish = r);
  let calls = 0;
  const engine = new ScheduleEngine(store, { execute: async (id) => {
    calls++; await done; return store.updateRun(id, (r) => ({ ...r, status: "failed" }));
  } });
  assert.equal(engine.dispatchRun(run.id), true);
  assert.equal(engine.dispatchRun(run.id), false);
  finish(); await engine.waitForIdle();
  assert.equal(calls, 1);
  assert.equal(store.getSchedule("once")?.consecutiveFailures, 1);
});

function schedule(
  id: string,
  overrides: Partial<ScheduleDefinition> = {},
): ScheduleDefinition {
  return {
    id,
    version: 1,
    name: id,
    description: "",
    executionMode: "assistant",
    trigger: {
      type: "interval",
      intervalSeconds: 300,
      startsAt: "2026-08-22T23:00:00.000Z",
      timezone: "Asia/Shanghai",
    },
    prompt: "执行",
    notificationChannelIds: [],
    notifyOnFailure: true,
    notificationSummaryMaxChars: 800,
    status: "active",
    maxRuntimeSeconds: 900,
    maxHeartbeatWaitSeconds: 600,
    maxConsecutiveFailures: 3,
    consecutiveFailures: 0,
    nextRunAt: NOW.toISOString(),
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    ...overrides,
  };
}

function successfulExecutor(
  store: ScheduleStore,
  calls: string[],
): ScheduleRunExecutor {
  return {
    execute: async (runId) => {
      calls.push(runId);
      return store.updateRun(runId, (run) => ({
        ...run,
        status: "succeeded",
        finishedAt: NOW.toISOString(),
        updatedAt: NOW.toISOString(),
      }));
    },
  };
}

test("到期任务只派发一次并推进下一次时间", async () => {
  const store = new ScheduleStore({ schedules: [schedule("schedule-1")] });
  const calls: string[] = [];
  const engine = new ScheduleEngine(store, successfulExecutor(store, calls), {
    now: () => new Date(NOW),
  });

  await engine.tick();
  await engine.waitForIdle();
  await engine.tick();

  assert.equal(calls.length, 1);
  assert.equal(store.listRuns().total, 1);
  assert.equal(
    store.getSchedule("schedule-1")?.nextRunAt,
    "2026-08-23T00:05:00.000Z",
  );
});

test("停机期间错过多个周期只补跑最近一轮", async () => {
  const store = new ScheduleStore({
    schedules: [schedule("schedule-1", {
      nextRunAt: "2026-08-22T20:00:00.000Z",
    })],
  });
  const calls: string[] = [];
  const engine = new ScheduleEngine(store, successfulExecutor(store, calls), {
    now: () => new Date(NOW),
  });

  await engine.tick();
  await engine.waitForIdle();

  assert.equal(calls.length, 1);
  assert.equal(store.listRuns().total, 1);
  assert.equal(
    store.getSchedule("schedule-1")?.nextRunAt,
    "2026-08-23T00:05:00.000Z",
  );
});

test("同任务上一轮未完成时新计划点标记 skipped_busy", async () => {
  const definition = schedule("schedule-1");
  const store = new ScheduleStore({ schedules: [definition] });
  const previous = store.createRun({
    scheduleId: definition.id,
    plannedAt: "2026-08-22T23:55:00.000Z",
    now: "2026-08-22T23:55:00.000Z",
  });
  store.updateRun(previous.id, (run) => ({ ...run, status: "running" }));
  const calls: string[] = [];
  const engine = new ScheduleEngine(store, successfulExecutor(store, calls), {
    now: () => new Date(NOW),
  });

  await engine.tick();

  assert.equal(calls.length, 0);
  assert.equal(store.listRuns({ status: "skipped_busy" }).total, 1);
  assert.equal(store.listRuns().total, 2);
});

test("超过 24 小时的一次性任务直接过期", async () => {
  const store = new ScheduleStore({
    schedules: [schedule("once", {
      trigger: {
        type: "once",
        runAt: "2026-08-21T00:00:00.000Z",
        timezone: "Asia/Shanghai",
      },
      nextRunAt: "2026-08-21T00:00:00.000Z",
    })],
  });
  const calls: string[] = [];
  const engine = new ScheduleEngine(store, successfulExecutor(store, calls), {
    now: () => new Date(NOW),
  });

  await engine.tick();

  assert.equal(calls.length, 0);
  assert.equal(store.listRuns().total, 0);
  assert.equal(store.getSchedule("once")?.status, "expired");
});

test("连续失败三次后自动暂停", async () => {
  const definition = schedule("schedule-1", {
    consecutiveFailures: 2,
  });
  const store = new ScheduleStore({ schedules: [definition] });
  const executor: ScheduleRunExecutor = {
    execute: async (runId) => store.updateRun(runId, (run) => ({
      ...run,
      status: "failed",
      errorCode: "test_failure",
      finishedAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
    })),
  };
  const engine = new ScheduleEngine(store, executor, {
    now: () => new Date(NOW),
  });

  await engine.tick();
  await engine.waitForIdle();

  assert.equal(store.getSchedule(definition.id)?.consecutiveFailures, 3);
  assert.equal(store.getSchedule(definition.id)?.status, "paused");
});

test("立即执行记录可以直接派发且不改变下一计划时间", async () => {
  const definition = schedule("schedule-1", {
    nextRunAt: "2026-08-23T01:00:00.000Z",
  });
  const store = new ScheduleStore({ schedules: [definition] });
  const run = store.createRun({
    scheduleId: definition.id,
    plannedAt: NOW.toISOString(),
    now: NOW.toISOString(),
  });
  const calls: string[] = [];
  const engine = new ScheduleEngine(store, successfulExecutor(store, calls), {
    now: () => new Date(NOW),
  });

  assert.equal(engine.dispatchRun(run.id), true);
  await engine.waitForIdle();

  assert.deepEqual(calls, [run.id]);
  assert.equal(
    store.getSchedule(definition.id)?.nextRunAt,
    "2026-08-23T01:00:00.000Z",
  );
});

test("启动时最多恢复最近活动运行且不新建重复计划点", async () => {
  const definition = schedule("schedule-1", {
    nextRunAt: "2026-08-23T01:00:00.000Z",
  });
  const store = new ScheduleStore({ schedules: [definition] });
  const run = store.createRun({
    scheduleId: definition.id,
    plannedAt: NOW.toISOString(),
    now: NOW.toISOString(),
  });
  store.updateRun(run.id, (current) => ({ ...current, status: "running" }));
  const recovered: string[] = [];
  const engine = new ScheduleEngine(store, {
    execute: async () => {
      throw new Error("not_called");
    },
    recover: async (runId) => {
      recovered.push(runId);
      return store.updateRun(runId, (current) => ({
        ...current,
        status: "succeeded",
      }));
    },
  }, {
    now: () => new Date(NOW),
    setTimer: () => ({}) as NodeJS.Timeout,
    clearTimer: () => {},
  });

  engine.start();
  await engine.waitForIdle();
  engine.stop();

  assert.deepEqual(recovered, [run.id]);
  assert.equal(store.listRuns().total, 1);
  assert.equal(store.getSchedule("schedule-1")?.lastRunStatus, "succeeded");
});

test("start 和 stop 始终只维护一个计时器", () => {
  const store = new ScheduleStore({
    schedules: [schedule("schedule-1", {
      nextRunAt: "2026-08-23T00:05:00.000Z",
    })],
  });
  const timers: Array<{ callback: () => void; delay: number; cleared: boolean }> = [];
  const engine = new ScheduleEngine(store, { execute: async () => {
    throw new Error("not_called");
  } }, {
    now: () => new Date(NOW),
    setTimer: (callback, delay) => {
      const timer = { callback, delay, cleared: false };
      timers.push(timer);
      return timer as unknown as NodeJS.Timeout;
    },
    clearTimer: (timer) => {
      (timer as unknown as { cleared: boolean }).cleared = true;
    },
  });

  engine.start();
  engine.refresh();
  engine.stop();

  assert.equal(timers.length, 2);
  assert.equal(timers[0]?.cleared, true);
  assert.equal(timers[1]?.cleared, true);
  assert.equal(timers[1]?.delay, 300_000);
});

test("旧版本执行失败不暂停刚修改 Provider 的任务", async () => {
  const store = new ScheduleStore({ schedules: [schedule("updated", { maxConsecutiveFailures: 1 })] });
  const engine = new ScheduleEngine(store, { execute: async (runId) => {
    const original = store.getSchedule("updated")!;
    store.updateSchedule(original.id, original.version, (current) => ({ ...current, providerConfigId: "new-provider" }));
    return store.updateRun(runId, (run) => ({ ...run, scheduleVersion: original.version,
      status: "failed", errorCode: "upstream_failed", finishedAt: NOW.toISOString() }));
  } }, { now: () => NOW });
  await engine.tick();
  await engine.waitForIdle();
  const current = store.getSchedule("updated")!;
  assert.equal(current.providerConfigId, "new-provider");
  assert.equal(current.status, "active");
  assert.equal(current.consecutiveFailures, 0);
  assert.equal(current.lastRunStatus, "failed");
});
