import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createConsoleApi } from "./console-assets/console-api.js";
import {
  buildScheduleInput,
  buildScheduleQuery,
  scheduleSessionOptions,
  scheduleTriggerLabel,
} from "./console-assets/console-schedules.js";

test("定时任务查询使用服务端分页、搜索和筛选", () => {
  assert.equal(
    buildScheduleQuery({
      offset: 20,
      limit: 20,
      search: " 每日新闻 ",
      status: "active",
      executionMode: "assistant",
    }),
    "/schedules?offset=20&limit=20&search=%E6%AF%8F%E6%97%A5%E6%96%B0%E9%97%BB&status=active&executionMode=assistant",
  );
});

test("不同模式只提交自身允许的资源字段", () => {
  const base = {
    name: "每日新闻",
    description: "工作日早报",
    triggerType: "cron",
    cronExpression: "0 9 * * 1-5",
    timezone: "Asia/Shanghai",
    prompt: "搜索并总结今天的重要新闻",
    workspacePath: "/data/project",
    targetSessionId: "session-1",
    skillName: "news",
    model: "gpt-5.6-sol",
    reasoningEffort: "high",
    serviceTier: "fast",
    notificationChannelIds: ["channel-1"],
    notifyOnFailure: true,
    maxRuntimeSeconds: 900,
    maxHeartbeatWaitSeconds: 600,
  };

  const assistant = buildScheduleInput({
    ...base,
    executionMode: "assistant",
  }, new Date("2026-08-23T00:00:00.000Z"));
  assert.equal(assistant.workspacePath, undefined);
  assert.equal(assistant.targetSessionId, undefined);
  assert.equal(assistant.skillName, undefined);
  assert.equal(assistant.permissionMode, undefined);

  const development = buildScheduleInput({
    ...base,
    executionMode: "development",
  }, new Date("2026-08-23T00:00:00.000Z"));
  assert.equal(development.workspacePath, "/data/project");
  assert.equal(development.skillName, "news");
  assert.equal(development.permissionMode, "auto");
  assert.equal(development.targetSessionId, undefined);

  const heartbeat = buildScheduleInput({
    ...base,
    executionMode: "heartbeat",
  }, new Date("2026-08-23T00:00:00.000Z"));
  assert.equal(heartbeat.targetSessionId, "session-1");
  assert.equal(heartbeat.workspacePath, undefined);
  assert.equal(heartbeat.skillName, undefined);
  assert.equal(heartbeat.model, undefined);
});

test("定时任务会话选项来自显式会话集合并过滤不可恢复项", () => {
  assert.deepEqual(scheduleSessionOptions([
    {
      id: "session-1",
      displayName: "每日新闻",
      title: "旧标题",
      canResume: true,
    },
    {
      id: "session-2",
      displayName: "   ",
      title: "研发任务",
    },
    {
      id: "session-3",
      title: "不可恢复",
      canResume: false,
    },
    {
      id: "",
      title: "缺少 ID",
    },
  ]), [
    { value: "session-1", label: "每日新闻" },
    { value: "session-2", label: "研发任务" },
  ]);
});

test("间隔和单次触发转换为 Gateway 结构", () => {
  const interval = buildScheduleInput({
    name: "轮询",
    executionMode: "assistant",
    triggerType: "interval",
    intervalMinutes: 30,
    intervalStartsAt: "2026-08-23T10:00",
    timezone: "Asia/Shanghai",
    prompt: "检查状态",
  }, new Date("2026-08-23T00:00:00.000Z"));
  assert.deepEqual(interval.trigger, {
    type: "interval",
    intervalSeconds: 1800,
    startsAt: "2026-08-23T02:00:00.000Z",
    timezone: "Asia/Shanghai",
  });

  const once = buildScheduleInput({
    name: "提醒",
    executionMode: "assistant",
    triggerType: "once",
    runAt: "2026-08-24T09:30",
    timezone: "Asia/Shanghai",
    prompt: "提醒我查看报告",
  }, new Date("2026-08-23T00:00:00.000Z"));
  assert.equal(once.trigger.type, "once");
  assert.equal(once.trigger.runAt, "2026-08-24T01:30:00.000Z");
  assert.match(scheduleTriggerLabel(once.trigger), /单次/);
});

test("Console 自动化页面保留任务、执行记录和任务编辑抽屉，渠道管理归属系统", () => {
  const html = readFileSync(
    new URL("./console-assets/index.html", import.meta.url),
    "utf8",
  );
  const source = readFileSync(
    new URL("./console-assets/console-schedules.js", import.meta.url),
    "utf8",
  );
  const css = readFileSync(
    new URL("./console-assets/console-schedules.css", import.meta.url),
    "utf8",
  );

  assert.match(html, /data-view="automation"/);
  assert.match(html, /id="view-automation"/);
  assert.match(html, /data-schedule-tab="tasks"/);
  assert.match(html, /data-schedule-tab="runs"/);
  assert.doesNotMatch(html, /data-schedule-tab="channels"/);
  assert.match(html, /id="view-system"[\s\S]*id="gatewayChannelList"/);
  assert.match(html, /id="scheduleEditorDialog"[\s\S]*?role="dialog"/);
  assert.match(source, /actionLocks/);
  assert.match(source, /confirmAction = async \(\) => false/);
  assert.match(source, /title: t\("删除定时任务"\)/);
  assert.doesNotMatch(source, /windowRef\.confirm/);
  assert.match(source, /loadEditorChannels/);
  assert.match(source, /requestJson\("\/schedule-options"\)/);
  assert.match(html, /id="scheduleEditorProvider"/);
  assert.match(html, /id="scheduleEditorNotificationMode"/);
  assert.doesNotMatch(source, /notification-channels\/ilink\/qr/);
  assert.match(css, /\.schedule-table/);
  assert.match(css, /\.schedule-editor-drawer/);
  assert.match(css, /@media \(max-width: 760px\)/);
  assert.match(css, /\.schedule-table-header\s*\{\s*display:\s*none;/);
  assert.match(css, /\.schedule-task-row,[\s\S]*?grid-template-columns:\s*minmax\(0, 1fr\) auto;/);
});

test("Console API 显示 Gateway 返回的稳定错误码", async () => {
  const api = createConsoleApi({
    fetchImpl: async () => new Response(
      JSON.stringify({ error: "schedule_version_conflict" }),
      { status: 409, headers: { "Content-Type": "application/json" } },
    ),
  });
  await assert.rejects(
    () => api.requestJson("/schedules/schedule-1"),
    /schedule_version_conflict/,
  );
});
