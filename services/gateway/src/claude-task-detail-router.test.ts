import assert from "node:assert/strict";
import test from "node:test";
import { ClaudeTaskDetailRouter } from "./claude-task-detail-router.js";

const started = (taskId = "task-1", kind = "local_agent") => ({
  type: "system", subtype: "task_started", task_id: taskId, task_type: kind,
  tool_use_id: `spawn-${taskId}`, description: "检查项目", subagent_type: "Explore",
});
test("Claude 发起锚来自 started，进度与同 run 重复启动不换锚，新 run 才重绑", () => {
  const router = new ClaudeTaskDetailRouter();
  const first = router.consume({ ...started(), run_id: "01" }, "parent-1").updates[0]!.update;
  assert.equal(first.parentTurnId, "parent-1");
  assert.equal(first.originToolCallId, "spawn-task-1");
  const duplicate = router.consume({ ...started(), run_id: "01", tool_use_id: "different" }, "parent-2").updates[0]!.update;
  assert.equal(duplicate.originToolCallId, "spawn-task-1");
  assert.equal(duplicate.parentTurnId, "parent-1");
  const progress = router.consume({ type: "system", subtype: "task_progress", task_id: "task-1",
    run_id: "01", tool_use_id: "child-tool", last_tool_name: "Read" }, "parent-2").updates[0]!.update;
  assert.equal(progress.originToolCallId, "spawn-task-1");
  assert.equal(progress.parentTurnId, "parent-1");
  const next = router.consume({ ...started(), run_id: "02", tool_use_id: "spawn-new" }, "parent-2").updates[0]!.update;
  assert.equal(next.parentTurnId, "parent-2");
  assert.equal(next.originToolCallId, "spawn-new");
  assert.notEqual(next.threadId, first.threadId);
  const missing = router.consume({ ...started(), run_id: "03", tool_use_id: undefined }, "parent-3").updates[0]!.update;
  assert.equal(missing.parentTurnId, "parent-3");
  assert.equal(missing.originToolCallId, undefined, "新 run 不得继承旧调用锚");
});

const assistant = (parent: string | null, content: unknown[], uuid = "message-1") => ({
  type: "assistant", parent_tool_use_id: parent, uuid, message: { id: "assistant-1", content },
});

test("子文本及通用工具独立详情可读，未知身份绝不回落父Timeline", () => {
  const router = new ClaudeTaskDetailRouter();
  const orphan = router.consume(assistant("spawn-task-1", [{ type: "text", text: "先到达的分析" }]), "turn-1");
  assert.equal(orphan.isolated, true);
  assert.equal(orphan.outputs.length, 0);
  const start = router.consume(started(), "turn-1");
  assert.ok(start.updates[0]?.update.threadId);
  assert.equal(start.outputs.at(-1)?.jsonPayload.item && (start.outputs.at(-1)!.jsonPayload.item as any).text, "先到达的分析");
  const tool = router.consume(assistant("spawn-task-1", [{ type: "tool_use", id: "read-1", name: "Read", input: { file_path: "a.ts" } }], "message-2"), "turn-1");
  assert.equal((tool.outputs[0]?.jsonPayload.item as any).type, "claudeTool");
  assert.equal((tool.outputs[0]?.jsonPayload.item as any).status, "running");
  const result = router.consume({ type: "user", parent_tool_use_id: "spawn-task-1", message: { content: [{ type: "tool_result", tool_use_id: "read-1", content: "源码内容", is_error: true }] } }, "turn-1");
  assert.equal((result.outputs[0]?.jsonPayload.item as any).output, "源码内容");
  assert.equal((result.outputs[0]?.jsonPayload.item as any).status, "failed");
  assert.equal((result.outputs[0]?.jsonPayload.item as any).id, (tool.outputs[0]?.jsonPayload.item as any).id);
});

test("工具 timeline 首次观测时间不随重复 progress、结果、收尾或普通活动刷新", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-11-02T00:00:00.000Z") });
  const router = new ClaudeTaskDetailRouter();
  router.consume(started(), "turn");
  const frame = assistant("spawn-task-1", [{ type: "tool_use", id: "read", name: "Read", input: {} }]);
  const first = router.consume(frame, "turn");
  const timeline = (batch: typeof first) => (batch.outputs.find((output) => output.jsonPayload.itemId === "read")!.jsonPayload.item as any).timelineItem;
  const createdAt = timeline(first).createdAt;
  t.mock.timers.tick(1000);
  assert.equal(router.consume(frame, "turn").outputs.length, 0);
  assert.equal(timeline(router.consume({ ...frame, uuid: "duplicate-tool" }, "turn")).createdAt, createdAt);
  for (let i = 1; i <= 3; i++) {
    t.mock.timers.tick(1000);
    const next = timeline(router.consume({ type: "tool_progress", parent_tool_use_id: "spawn-task-1",
      tool_use_id: "read", elapsed_time_seconds: i }, "turn"));
    assert.equal(next.createdAt, createdAt);
    assert.notEqual(next.updatedAt, createdAt);
  }
  const progress = router.consume({ type: "system", subtype: "task_progress", task_id: "task-1",
    summary: "仍在分析", last_tool_name: "Read", usage: { tool_uses: 3 } }, "turn");
  assert.equal(progress.updates[0]?.update.toolCallCount, 3);
  assert.equal(progress.outputs.some((output) => (output.jsonPayload.item as any).timelineItem?.kind === "tool-call"), false);
  assert.equal(timeline(router.finalize("turn", "cancelled")).createdAt, createdAt);
  const lateResult = router.consume({ type: "user", parent_tool_use_id: "spawn-task-1",
    message: { content: [{ type: "tool_result", tool_use_id: "read", content: "迟到结果" }] } }, "turn");
  assert.equal(lateResult.outputs.length, 0);
});

test("同message.id的多个完整文本块不覆盖，重复uuid不重复下发", () => {
  const router = new ClaudeTaskDetailRouter();
  router.consume(started(), "turn");
  const first = assistant("spawn-task-1", [{ type: "text", text: "第一段" }], "uuid-1");
  const a = router.consume(first, "turn");
  const b = router.consume(assistant("spawn-task-1", [{ type: "text", text: "第二段" }], "uuid-2"), "turn");
  assert.notEqual((a.outputs[0]?.jsonPayload.item as any).id, (b.outputs[0]?.jsonPayload.item as any).id);
  assert.equal(router.consume(first, "turn").outputs.length, 0);
});

test("后台Bash显示命令身份与可获取输出，未知exitCode不制造成功码", () => {
  const router = new ClaudeTaskDetailRouter();
  router.consume(assistant(null, [{ type: "tool_use", id: "spawn-shell", name: "Bash", input: { command: "npm test > output.log" } }]), "turn");
  const start = router.consume(started("shell", "local_bash"), "turn");
  assert.equal(start.updates[0]?.update.role, "后台命令");
  assert.match(String((start.outputs[1]?.jsonPayload.item as any).text), /重定向/);
  assert.equal(start.outputs.at(-1)?.jsonPayload.sourceProvider, "claude-code");
  const result = router.consume({ type: "user", parent_tool_use_id: null, tool_use_result: { stdout: "运行中\n", stderr: "" }, message: { content: [{ type: "tool_result", tool_use_id: "spawn-shell", content: "运行中" }] } }, "turn");
  const item = result.outputs.at(-1)?.jsonPayload.item as any;
  assert.equal(result.isolated, false, "父线程发起的 Bash 结果仍须完成父命令卡");
  assert.equal(item.type, "commandExecution");
  assert.equal(item.command, "npm test > output.log");
  assert.equal(item.aggregatedOutput, "运行中\n");
  assert.equal(item.exitCode, undefined);
  const end = router.consume({ type: "system", subtype: "task_notification", task_id: "shell", status: "failed", summary: "命令失败", output_file: "/private/secret" }, "turn");
  assert.equal(end.updates[0]?.update.status, "failed");
  assert.equal((end.outputs[0]?.jsonPayload.item as any).text, "命令失败");
});

test("多tool_result逐块读取结构化结果，不串顶层stdout退出码且乱序补载保持规则", () => {
  for (const resultsFirst of [false, true]) {
    const router = new ClaudeTaskDetailRouter();
    router.consume(started(), "turn");
    const tools = assistant("spawn-task-1", [
      { type: "tool_use", id: "a", name: "Bash", input: { command: "a" } },
      { type: "tool_use", id: "b", name: "Bash", input: { command: "b" } },
    ]);
    const results = { type: "user", parent_tool_use_id: "spawn-task-1",
      tool_use_result: { stdout: "错误的共享输出", exitCode: 42, interrupted: true },
      message: { content: [
        { type: "tool_result", tool_use_id: "a", content: "文本A", tool_use_result: { stdout: "独立A", exitCode: 7 }, is_error: true },
        { type: "tool_result", tool_use_id: "b", content: "独立B" },
      ] } };
    const batch = resultsFirst
      ? (router.consume(results, "turn"), router.consume(tools, "turn"))
      : (router.consume(tools, "turn"), router.consume(results, "turn"));
    const completed = batch.outputs.filter((event) => event.eventType === "item/completed");
    const a = completed.find((event) => event.jsonPayload.itemId === "a")!.jsonPayload.item as any;
    const b = completed.find((event) => event.jsonPayload.itemId === "b")!.jsonPayload.item as any;
    assert.deepEqual([a.aggregatedOutput, a.exitCode, a.status], ["独立A", 7, "failed"]);
    assert.deepEqual([b.aggregatedOutput, b.exitCode, b.status], ["独立B", undefined, "completed"]);
  }
});

test("后台Bash启动回执保持started/running，最终失败成功取消均替换同一卡片", () => {
  for (const [notificationStatus, expected] of [["failed", "failed"], ["completed", "completed"], ["stopped", "cancelled"]]) {
    const router = new ClaudeTaskDetailRouter();
    router.consume(assistant(null, [{ type: "tool_use", id: "spawn-shell", name: "Bash", input: { command: "npm test" } }]), "turn");
    router.consume(started("shell", "local_bash"), "turn");
    const receipt = router.consume({ type: "user", parent_tool_use_id: null,
      tool_use_result: { backgroundTaskId: "shell", stdout: "后台已启动", exitCode: 0 },
      message: { content: [{ type: "tool_result", tool_use_id: "spawn-shell", content: "启动回执", is_error: false }] } }, "turn");
    const command = receipt.outputs.find((event) => event.jsonPayload.itemId === "spawn-shell")!;
    assert.equal(command.eventType, "item/started");
    assert.equal((command.jsonPayload.item as any).status, "running");
    assert.equal((command.jsonPayload.item as any).exitCode, undefined);
    const ended = router.consume({ type: "system", subtype: "task_notification", task_id: "shell", status: notificationStatus, summary: "终态摘要" }, "turn");
    const finalCommand = ended.outputs.find((event) => event.jsonPayload.itemId === "spawn-shell")!;
    assert.equal(finalCommand.eventType, "item/completed");
    assert.equal((finalCommand.jsonPayload.item as any).status, expected);
    assert.equal((finalCommand.jsonPayload.item as any).exitCode, undefined);
    assert.equal(finalCommand.threadId, command.threadId);
  }
});

test("tool_result先到达时有限缓冲，工具登记后补全且不把子摘要混入父", () => {
  const router = new ClaudeTaskDetailRouter();
  router.consume(started(), "turn");
  const result = { type: "user", parent_tool_use_id: "spawn-task-1", message: { content: [{ type: "tool_result", tool_use_id: "read-late", content: "迟到关联结果" }] } };
  assert.equal(router.consume(result, "turn").outputs.length, 0);
  const tool = router.consume(assistant("spawn-task-1", [{ type: "tool_use", id: "read-late", name: "Read", input: {} }]), "turn");
  assert.equal((tool.outputs.at(-1)?.jsonPayload.item as any).output, "迟到关联结果");
  assert.equal((tool.outputs.at(-1)?.jsonPayload.item as any).status, "completed");
  const summary = router.consume({ type: "tool_use_summary", preceding_tool_use_ids: ["read-late"], summary: "子工具摘要" }, "turn");
  assert.equal(summary.isolated, true);
  assert.equal((summary.outputs[0]?.jsonPayload.item as any).text, "子工具摘要");
});

test("终态先到后补started能关联，迟到progress不复活", () => {
  const router = new ClaudeTaskDetailRouter();
  const terminal = { type: "system", subtype: "task_notification", task_id: "task-1", status: "completed", summary: "完成摘要" };
  router.consume(terminal, "turn-1");
  const batch = router.consume(started(), "turn-1");
  assert.equal(batch.updates.at(-1)?.update.status, "completed");
  assert.equal(router.consume({ type: "system", subtype: "task_progress", task_id: "task-1" }, "turn-1").updates.length, 0);
  assert.equal(router.consume(started(), "turn-1").updates.length, 0);
});

test("暖进程跨轮迟到输出归旧轮次，另一会话无法借用映射", () => {
  const router = new ClaudeTaskDetailRouter();
  router.consume(started(), "turn-1");
  const late = assistant("spawn-task-1", [{ type: "text", text: "旧轮输出" }]);
  const result = router.consume(late, "turn-2");
  assert.equal(result.outputs[0]?.turnId, "turn-1");
  const other = new ClaudeTaskDetailRouter().consume(late, "turn-2");
  assert.equal(other.isolated, true);
  assert.equal(other.outputs.length, 0);
});

test("同task_id恢复仅新run_id可复活，旧run终态与旧tool别名不会串线", () => {
  const router = new ClaudeTaskDetailRouter();
  const first = router.consume({ ...started(), run_id: "run-01" }, "turn-1");
  router.consume({ type: "system", subtype: "task_notification", task_id: "task-1", run_id: "run-01", status: "completed" }, "turn-1");
  const next = router.consume({ ...started(), tool_use_id: "spawn-new", run_id: "run-02" }, "turn-2");
  assert.equal(next.updates[0]?.turnId, "turn-2");
  assert.equal(next.updates[0]?.update.status, "running");
  assert.notEqual(first.updates[0]?.update.threadId, next.updates[0]?.update.threadId);
  assert.equal(router.consume({ type: "system", subtype: "task_notification", task_id: "task-1", run_id: "run-01", status: "failed" }, "turn-2").updates.length, 0);
  assert.equal(router.consume({ type: "system", subtype: "task_notification", task_id: "task-1", status: "failed" }, "turn-2").updates.length, 0);
  assert.equal(router.consume(assistant("spawn-task-1", [{ type: "text", text: "旧run" }]), "turn-2").outputs.length, 0);
  assert.equal(router.consume(assistant("spawn-new", [{ type: "text", text: "新run" }], "new"), "turn-2").outputs.length, 1);
});

test("别名agent_id和取消收尾，任务与文本状态有界", () => {
  const router = new ClaudeTaskDetailRouter();
  router.consume({ ...started(), agent_id: "real-agent" }, "turn");
  const output = router.consume({ ...assistant(null, [{ type: "tool_use", id: "run-1", name: "Bash", input: { command: "wait" } }]), agent_id: "real-agent" }, "turn");
  assert.equal(output.isolated, true);
  assert.equal(output.outputs.length, 1);
  const stopped = router.finalize("turn", "cancelled");
  assert.equal(stopped.updates[0]?.update.status, "interrupted");
  assert.equal((stopped.outputs[0]?.jsonPayload.item as any).status, "cancelled");
  for (let i = 0; i < 40; i++) router.consume(started(`task-${i}`), "turn");
  assert.equal(router.finalize("turn", "failed").updates.length, 20);
  const limited = new ClaudeTaskDetailRouter();
  limited.consume(started(), "turn");
  const huge = limited.consume(assistant("spawn-task-1", [{ type: "text", text: "x".repeat(100000) }]), "turn");
  assert.ok(String((huge.outputs[0]?.jsonPayload.item as any).text).length < 33000);
});
