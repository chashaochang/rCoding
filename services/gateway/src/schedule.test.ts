import assert from "node:assert/strict";
import test from "node:test";
import {
  computeNextRunAt,
  parseScheduleInput,
  type ScheduleDefinition,
} from "./schedule.js";

const NOW = new Date("2026-08-23T00:00:00.000Z");

function baseInput(overrides: Record<string, unknown> = {}) {
  return {
    name: "每日 AI 新闻",
    executionMode: "assistant",
    trigger: {
      type: "cron",
      expression: "0 8 * * *",
      timezone: "Asia/Shanghai",
    },
    prompt: "搜索最近一天的 AI 新闻并整理来源。",
    notificationChannelIds: [],
    ...overrides,
  };
}

test("解析日常助手定时任务并计算上海时区的下一次触发", () => {
  const input = parseScheduleInput(baseInput(), NOW);

  assert.equal(input.executionMode, "assistant");
  assert.equal(input.trigger.type, "cron");
  assert.equal(input.trigger.timezone, "Asia/Shanghai");
  assert.equal(
    computeNextRunAt(input.trigger, NOW),
    "2026-08-24T00:00:00.000Z",
  );
});

test("日常助手可选择来源会话或隔离投递且其他模式拒绝来源投递", () => {
  const sourceSession = parseScheduleInput(
    baseInput({ deliveryMode: "source_session" }),
    NOW,
  );
  const isolated = parseScheduleInput(
    baseInput({ deliveryMode: "isolated" }),
    NOW,
  );

  assert.equal(sourceSession.deliveryMode, "source_session");
  assert.equal(isolated.deliveryMode, "isolated");
  assert.throws(
    () => parseScheduleInput(baseInput({ deliveryMode: "unknown" }), NOW),
    /schedule_delivery_mode_unsupported/,
  );
  assert.throws(
    () => parseScheduleInput(baseInput({
      executionMode: "development",
      workspacePath: "/data/project",
      deliveryMode: "source_session",
    }), NOW),
    /schedule_delivery_mode_not_allowed/,
  );
  assert.throws(
    () => parseScheduleInput(baseInput({
      executionMode: "heartbeat",
      targetSessionId: "session-1",
      deliveryMode: "isolated",
    }), NOW),
    /schedule_delivery_mode_not_allowed/,
  );
});

test("研发定时任务只允许 auto 权限和一个 Skill", () => {
  const input = parseScheduleInput(
    baseInput({
      executionMode: "development",
      workspacePath: "/data/project",
      permissionMode: "auto",
      skillName: "systematic-debugging",
    }),
    NOW,
  );

  assert.equal(input.workspacePath, "/data/project");
  assert.equal(input.permissionMode, "auto");
  assert.equal(input.skillName, "systematic-debugging");

  assert.throws(
    () => parseScheduleInput(baseInput({
      executionMode: "development",
      workspacePath: "/data/project",
      permissionMode: "full",
    }), NOW),
    /schedule_permission_mode_unsupported/,
  );
  assert.throws(
    () => parseScheduleInput(baseInput({
      executionMode: "development",
      workspacePath: "/data/project",
      skillNames: ["one", "two"],
    }), NOW),
    /schedule_skill_limit_exceeded/,
  );
});

test("Heartbeat 必须绑定目标会话且不能携带工作区", () => {
  const input = parseScheduleInput(
    baseInput({
      executionMode: "heartbeat",
      targetSessionId: "session-1",
    }),
    NOW,
  );

  assert.equal(input.targetSessionId, "session-1");
  assert.throws(
    () => parseScheduleInput(baseInput({ executionMode: "heartbeat" }), NOW),
    /schedule_target_session_required/,
  );
  assert.throws(
    () => parseScheduleInput(baseInput({
      executionMode: "heartbeat",
      targetSessionId: "session-1",
      workspacePath: "/data/project",
    }), NOW),
    /schedule_workspace_not_allowed/,
  );
});

test("间隔任务最短五分钟且下一次按计划起点推进", () => {
  const input = parseScheduleInput(
    baseInput({
      trigger: {
        type: "interval",
        intervalSeconds: 300,
        timezone: "Asia/Shanghai",
        startsAt: "2026-08-23T00:02:00.000Z",
      },
    }),
    NOW,
  );

  assert.equal(
    computeNextRunAt(input.trigger, new Date("2026-08-23T00:08:00.000Z")),
    "2026-08-23T00:12:00.000Z",
  );
  assert.throws(
    () => parseScheduleInput(baseInput({
      trigger: {
        type: "interval",
        intervalSeconds: 299,
        timezone: "Asia/Shanghai",
      },
    }), NOW),
    /schedule_interval_too_short/,
  );
});

test("一次性任务必须在未来且触发后没有下一次", () => {
  const input = parseScheduleInput(
    baseInput({
      trigger: {
        type: "once",
        runAt: "2026-08-23T00:05:00.000Z",
        timezone: "Asia/Shanghai",
      },
    }),
    NOW,
  );

  assert.equal(computeNextRunAt(input.trigger, NOW), "2026-08-23T00:05:00.000Z");
  assert.equal(
    computeNextRunAt(input.trigger, new Date("2026-08-23T00:05:00.000Z")),
    undefined,
  );
  assert.throws(
    () => parseScheduleInput(baseInput({
      trigger: {
        type: "once",
        runAt: "2026-08-22T23:59:59.000Z",
        timezone: "Asia/Shanghai",
      },
    }), NOW),
    /schedule_once_must_be_future/,
  );
});

test("拒绝未知时区、过长提示和过多通知渠道", () => {
  assert.throws(
    () => parseScheduleInput(baseInput({
      trigger: {
        type: "cron",
        expression: "0 8 * * *",
        timezone: "Mars/Olympus",
      },
    }), NOW),
    /schedule_timezone_invalid/,
  );
  assert.throws(
    () => parseScheduleInput(baseInput({ prompt: "a".repeat(20_001) }), NOW),
    /schedule_prompt_too_long/,
  );
  assert.throws(
    () => parseScheduleInput(baseInput({
      notificationChannelIds: ["1", "2", "3", "4", "5", "6"],
    }), NOW),
    /schedule_notification_channel_limit_exceeded/,
  );
});

test("领域对象可以保存资源边界和运行快照字段", () => {
  const schedule: ScheduleDefinition = {
    id: "schedule-1",
    version: 1,
    name: "每日 AI 新闻",
    description: "",
    executionMode: "assistant",
    trigger: {
      type: "cron",
      expression: "0 8 * * *",
      timezone: "Asia/Shanghai",
    },
    prompt: "搜索新闻",
    notificationChannelIds: [],
    status: "active",
    maxRuntimeSeconds: 900,
    maxHeartbeatWaitSeconds: 600,
    maxConsecutiveFailures: 3,
    consecutiveFailures: 0,
    nextRunAt: "2026-08-24T00:00:00.000Z",
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
  };

  assert.equal(schedule.maxRuntimeSeconds, 900);
  assert.equal(schedule.maxConsecutiveFailures, 3);
});
