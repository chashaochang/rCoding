import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

// @ts-expect-error Console 前端模块以纯 ESM JS 编写，单测直接加载源文件验证行为。
import {
  compactEventText,
  sessionMessageCategory,
  sessionMessageSearchText,
  sessionMessageViews,
  sessionPlanSnapshotFromMessage,
} from "./console-assets/console-utils.js";
// @ts-expect-error Console 前端模块以纯 ESM JS 编写。
import { sessionConversationEntries } from "./console-assets/console-session-stages.js";
// @ts-expect-error Console 前端模块以纯 ESM JS 编写。
import { localizeSessionEventSummary } from "./console-assets/console-session-event-i18n.js";

function loadConsoleSummaryHelpers() {
  const source = readFileSync(new URL("./console-assets/console.js", import.meta.url), "utf8");
  const start = source.indexOf("const GENERIC_REASONING_TEXTS =");
  const end = source.indexOf("function renderSessionStageView(");
  assert.ok(start > 0 && end > start, "应能定位 Console 摘要辅助函数源码");
  return runInNewContext(
    `${source.slice(start, end)}\n({ sessionStagePreviewText })`,
    {
      compactEventText,
    },
  ) as {
    sessionStagePreviewText: (view: unknown) => string;
  };
}

test("Console 计划快照支持 session-plan-updated、turn/plan/updated 与 timeline todo", () => {
  const fromPlanEvent = sessionPlanSnapshotFromMessage({
    type: "session-plan-updated",
    sessionId: "s-1",
    timestamp: "2026-11-27T07:00:00.000Z",
    payload: {
      turnId: "turn-1",
      explanation: "先排查再修复",
      steps: [
        { step: "定位原因", status: "completed" },
        { step: "提交验证", status: "inProgress" },
      ],
    },
  });
  assert.equal(fromPlanEvent?.completedCount, 1);
  assert.equal(fromPlanEvent?.totalCount, 2);
  assert.equal(fromPlanEvent?.explanation, "先排查再修复");

  const fromTurnOutput = sessionPlanSnapshotFromMessage({
    type: "session-output",
    sessionId: "s-1",
    timestamp: "2026-11-27T07:00:01.000Z",
    payload: {
      eventType: "turn/plan/updated",
      jsonPayload: {
        turnId: "turn-2",
        plan: [{ step: "构建部署", status: "done" }],
      },
    },
  });
  assert.equal(fromTurnOutput?.isCompleted, true);
  assert.equal(fromTurnOutput?.steps[0]?.step, "构建部署");

  const fromTimelineTodo = sessionPlanSnapshotFromMessage({
    type: "session-timeline",
    sessionId: "s-1",
    timestamp: "2026-11-27T07:00:02.000Z",
    payload: {
      items: [{
        itemId: "todo-1",
        turnId: "turn-3",
        kind: "todo",
        title: "任务清单",
        entries: [
          { text: "核对日志", status: "completed" },
          { text: "发布服务", status: "in-progress" },
        ],
      }],
    },
  });
  assert.equal(fromTimelineTodo?.completedCount, 1);
  assert.equal(fromTimelineTodo?.activeStep?.step, "发布服务");
});

test("Console 消息流将每轮 Plan 归并为独立 plan 卡片，且不丢失已完成计划", () => {
  const views = sessionMessageViews([
    {
      message: {
        type: "session-user-input",
        sessionId: "s-1",
        timestamp: "2026-11-27T07:00:00.000Z",
        payload: { prompt: "请帮我修复计划显示" },
      },
    },
    {
      message: {
        type: "session-plan-updated",
        sessionId: "s-1",
        timestamp: "2026-11-27T07:00:01.000Z",
        payload: {
          turnId: "turn-1",
          steps: [
            { step: "排查后端", status: "inProgress" },
            { step: "排查前端", status: "pending" },
          ],
        },
      },
    },
    {
      message: {
        type: "session-plan-updated",
        sessionId: "s-1",
        timestamp: "2026-11-27T07:00:05.000Z",
        payload: {
          turnId: "turn-1",
          explanation: "全部步骤已完成",
          steps: [
            { step: "排查后端", status: "completed" },
            { step: "排查前端", status: "completed" },
          ],
        },
      },
    },
    {
      message: {
        type: "session-output",
        sessionId: "s-1",
        timestamp: "2026-11-27T07:00:06.000Z",
        payload: {
          eventType: "item/completed",
          jsonPayload: {
            turnId: "turn-1",
            item: { id: "a-1", type: "agentMessage", text: "已修复完成。", phase: "final_answer" },
          },
        },
      },
    },
  ]);

  const plans = views.filter((view: { kind: string }) => view.kind === "plan");
  assert.equal(plans.length, 1);
  assert.equal(plans[0].id, "plan-turn-1");
  assert.equal(plans[0].isCompleted, true);
  assert.equal(sessionMessageCategory(plans[0]), "status");
  assert.match(sessionMessageSearchText(plans[0]), /排查前端/);

  const entries = sessionConversationEntries(views, { sessionStatus: "completed" });
  assert.deepEqual(
    entries.map((entry: { kind: string }) => entry.kind),
    ["user", "plan", "assistant"],
  );
});

test("Console 投影 Codex reasoning 摘要并跳过空白加密 reasoning 项", () => {
  const views = sessionMessageViews([
    {
      message: {
        type: "session-output",
        sessionId: "s-1",
        timestamp: "2026-11-27T07:01:00.000Z",
        payload: {
          eventType: "item/completed",
          jsonPayload: {
            turnId: "turn-1",
            item: { id: "rs-empty", type: "reasoning", summary: [] },
          },
        },
      },
    },
    {
      message: {
        type: "session-output",
        sessionId: "s-1",
        timestamp: "2026-11-27T07:01:01.000Z",
        payload: {
          eventType: "item/reasoning/summaryTextDelta",
          chunk: "先检查事件过滤，",
          jsonPayload: { turnId: "turn-1", itemId: "rs-rich", delta: "先检查事件过滤，" },
        },
      },
    },
    {
      message: {
        type: "session-output",
        sessionId: "s-1",
        timestamp: "2026-11-27T07:01:02.000Z",
        payload: {
          eventType: "item/completed",
          jsonPayload: {
            turnId: "turn-1",
            item: {
              id: "rs-rich",
              type: "reasoning",
              summary: ["先检查事件过滤，再补齐前端渲染"],
            },
          },
        },
      },
    },
  ]);

  assert.equal(views.length, 1);
  assert.equal(views[0].id, "reasoning-rs-rich");
  assert.equal(views[0].details[0]?.body, "先检查事件过滤，再补齐前端渲染");
});

test("Console 过程摘要优先展示真实思考正文与焦点提示，而非笼统的思考完成", () => {
  const { sessionStagePreviewText } = loadConsoleSummaryHelpers();
  const reasoningView = {
    kind: "event",
    eventType: "reasoning",
    label: "思考",
    text: "思考完成",
    details: [{ title: "思考过程", body: "先核对线上事件日志，确认 update_steps 被当成普通工具吞掉。" }],
  };
  assert.equal(
    localizeSessionEventSummary(reasoningView, { locale: "zh", t: (s: string) => s, tf: (s: string) => s }),
    "先核对线上事件日志，确认 update_steps 被当成普通工具吞掉。",
  );

  const stageWithReasoning = { kind: "stage", events: [reasoningView] };
  assert.match(sessionStagePreviewText(stageWithReasoning), /update_steps/);

  const stageWithFocus = {
    kind: "stage",
    events: [
      reasoningView,
      { kind: "event", eventType: "focus", label: "进度", text: "正在构建并验收 Gateway" },
    ],
  };
  assert.equal(sessionStagePreviewText(stageWithFocus), "正在构建并验收 Gateway");
});
