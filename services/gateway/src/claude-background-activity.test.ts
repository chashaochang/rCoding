import assert from "node:assert/strict";
import test from "node:test";
import { ClaudeBackgroundActivity } from "./claude-background-activity.js";

const event = (subtype: string, extra: Record<string, unknown> = {}) => ({ type: "system", subtype, ...extra });

test("后台活动独立于20项详情上限，任务终态及恢复按run隔离", () => {
  const activity = new ClaudeBackgroundActivity();
  for (let i = 0; i < 40; i++) activity.consume(event("task_started", { task_id: `${i}`, run_id: "1", task_type: "local_bash" }));
  for (let i = 0; i < 39; i++) activity.consume(event("task_notification", { task_id: `${i}`, run_id: "1", status: "completed" }));
  assert.equal(activity.running, true);
  activity.consume(event("task_notification", { task_id: "39", run_id: "1", status: "failed" }));
  assert.equal(activity.running, false);
  activity.consume(event("task_started", { task_id: "39", run_id: "1" }));
  assert.equal(activity.running, false);
  activity.consume(event("task_started", { task_id: "39", run_id: "2" }));
  activity.consume(event("task_notification", { task_id: "39", run_id: "1", status: "completed" }));
  assert.equal(activity.running, true);
  activity.consume(event("task_notification", { task_id: "39", run_id: "2", status: "stopped" }));
  assert.equal(activity.running, false);
});

test("完整快照替换、ambient排除、未知任务类型仍计入活动", () => {
  const activity = new ClaudeBackgroundActivity();
  activity.consume(event("task_started", { task_id: "watch", ambient: true }));
  assert.equal(activity.running, false);
  activity.consume(event("background_tasks_changed", { tasks: [
    { task_id: "workflow", task_type: "local_workflow" },
    { task_id: "watch", ambient: true },
  ] }));
  assert.equal(activity.running, true);
  activity.consume(event("background_tasks_changed", { tasks: [{ task_id: "watch", ambient: true }] }));
  assert.equal(activity.running, false);
});

test("后台启动回执不代表成功且迟到回执不能复活已结束任务", () => {
  const activity = new ClaudeBackgroundActivity();
  const receipt = { type: "user", tool_use_result: { backgroundTaskId: "bash", exitCode: 0 },
    message: { content: [{ type: "tool_result", tool_use_id: "tool" }] } };
  activity.consume(receipt);
  assert.equal(activity.running, true);
  activity.consume(event("task_notification", { task_id: "bash", status: "completed" }));
  activity.consume(receipt);
  assert.equal(activity.running, false);
});

test("快照不与乱序边沿混用，ambient变化不代表任务终态", () => {
  const activity = new ClaudeBackgroundActivity();
  activity.consume(event("task_started", { task_id: "task", run_id: "1", ambient: true }));
  activity.consume(event("background_tasks_changed", { tasks: [{ task_id: "task", run_id: "1", ambient: false }] }));
  assert.equal(activity.running, true);
  activity.consume(event("task_notification", { task_id: "task", run_id: "1", status: "completed" }));
  assert.equal(activity.running, true, "边沿先到不能提前清除权威快照");
  activity.consume(event("background_tasks_changed", { tasks: [] }));
  activity.consume(event("task_started", { task_id: "task", run_id: "1" }));
  assert.equal(activity.running, false, "迟到started不能复活快照已移除任务");
});

test("超过1024项保守保持活动，后续完整有界快照解除溢出", () => {
  const activity = new ClaudeBackgroundActivity();
  activity.consume(event("background_tasks_changed", { tasks: Array.from({ length: 1025 }, (_, i) => ({ task_id: `${i}` })) }));
  for (let i = 0; i < 1024; i++) activity.consume(event("task_notification", { task_id: `${i}`, status: "completed" }));
  assert.equal(activity.running, true);
  activity.consume(event("background_tasks_changed", { tasks: [] }));
  assert.equal(activity.running, false);
});
