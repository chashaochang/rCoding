import assert from "node:assert/strict";
import test from "node:test";
import { ClaudeTaskDetailRouter } from "./claude-task-detail-router.js";
import { buildClaudeToolDetail, mergeClaudeToolResult } from "./claude-sdk-tool-detail.js";
import { sessionMessageViews } from "./console-assets/console-utils.js";
import { normalizeSubagentDetailEntry } from "./console-assets/console-session-subagent-detail.js";
import { agentTimelineItemView } from "./console-assets/console-agent-timeline.js";
import { filterServerMessageForClient } from "./event-payload-filter.js";
import type { ServerMessage } from "./protocol.js";

const start = (router: ClaudeTaskDetailRouter, task = "a") => router.consume({
  type: "system", subtype: "task_started", task_id: task, task_type: "local_agent", tool_use_id: `spawn-${task}`,
}, "turn");
const assistant = (content: unknown[], uuid = "tool", parent = "spawn-a") => ({
  type: "assistant", uuid, parent_tool_use_id: parent, message: { id: "m", content },
});
const item = (batch: ReturnType<ClaudeTaskDetailRouter["consume"]>) => batch.outputs.at(-1)!.jsonPayload.item as any;

test("子工具使用主会话详情转换，Read/Edit/Search/Bash 信息一致且经过传输过滤仍可展示", () => {
  for (const [name, input, structured, output] of [
    ["Read", { file_path: "a.ts", offset: 2, limit: 3 }, { file: { content: "完整文件内容" } }, "已读取"],
    ["Edit", { file_path: "a.ts", old_string: "old", new_string: "new" }, { structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ["-old", "+new"] }] }, "已更新"],
    ["Grep", { pattern: "needle", path: "src" }, { filenames: ["a.ts", "b.ts"] }, "匹配两项"],
    ["Bash", { command: "npm test", cwd: "/repo" }, { stdout: "测试失败", exitCode: 7 }, "测试失败"],
  ] as const) {
    const router = new ClaudeTaskDetailRouter(); start(router);
    router.consume(assistant([{ type: "tool_use", id: "t", name, input }]), "turn");
    const result = router.consume({ type: "user", parent_tool_use_id: "spawn-a", tool_use_result: structured,
      message: { content: [{ type: "tool_result", tool_use_id: "t", content: output }] } }, "turn");
    const timeline = item(result).timelineItem;
    assert.deepEqual(timeline.detail, mergeClaudeToolResult(buildClaudeToolDetail(name, input), output, structured, name));
    const event = result.outputs[0]!;
    const envelope = filterServerMessageForClient({ type: "session-subagent-output", sessionId: "parent", timestamp: "now",
      payload: { ...event, jsonPayload: event.jsonPayload } } as unknown as ServerMessage, { includeRaw: false });
    const views = sessionMessageViews([normalizeSubagentDetailEntry({ message: JSON.parse(JSON.stringify(envelope)) })]);
    assert.equal(views.length, 1);
    const main = agentTimelineItemView(timeline);
    assert.deepEqual(views[0].details, main.details);
    assert.equal(views[0].text, main.text);
  }
});

test("可见思考摘要及文字流自包含快照，完整帧复用身份且 Console 不叠加正文", () => {
  for (const kind of ["text", "thinking"]) {
    const router = new ClaudeTaskDetailRouter(); start(router);
    let seq = 0;
    const stream = (event: unknown) => router.consume({ type: "stream_event", uuid: `s${seq++}`,
      parent_tool_use_id: "spawn-a", event }, "turn");
    stream({ type: "message_start", message: { id: "m" } });
    const initial = stream({ type: "content_block_start", index: 0, content_block: { type: kind, [kind]: "" } });
    const outputs = [...initial.outputs];
    for (let i = 0; i < 600; i++) outputs.push(...stream({ type: "content_block_delta", index: 0,
      delta: { type: `${kind}_delta`, [kind]: `片段${i};` } }).outputs);
    const stop = stream({ type: "content_block_stop", index: 0 }); outputs.push(...stop.outputs);
    assert.match(item(stop).text, /^片段0;/);
    assert.match(item(stop).text, /片段599;/);
    const full = router.consume(assistant([{ type: kind, [kind]: item(stop).text }], "full"), "turn");
    assert.equal(item(full).id, item(stop).id);
    assert.equal(item(full).timelineItem.kind, kind === "text" ? "assistant-message" : "reasoning");
    outputs.push(...full.outputs);
    assert.ok(outputs.length < 100, "密集增量必须合并，不能逐 token 写快照");
    const views = sessionMessageViews(outputs.map((entry) => ({ message: { type: "session-output", timestamp: "now",
      payload: { eventType: entry.eventType, jsonPayload: entry.jsonPayload } } })));
    assert.equal(views.length, 1);
    assert.equal(kind === "text" ? views[0].text : views[0].details[0].body, item(stop).text);
    const latestOnly = sessionMessageViews([{ message: { type: "session-output", timestamp: "now",
      payload: { eventType: full.outputs[0]!.eventType, jsonPayload: full.outputs[0]!.jsonPayload } } }]);
    assert.match(kind === "text" ? latestOnly[0].text : latestOnly[0].details[0].body, /^片段0;/);
  }
});

test("长参数保持结构且明确省略，错误与耗时可见，终态不复活且任务不串线", () => {
  const router = new ClaudeTaskDetailRouter(); start(router); start(router, "b");
  const first = router.consume(assistant([{ type: "tool_use", id: "t", name: "Edit", input: {
    file_path: "a.ts", old_string: "旧".repeat(50000), new_string: "新内容", token: "never-display",
  } }]), "turn");
  assert.equal(typeof item(first).input, "object");
  assert.equal(item(first).timelineItem.detail.path, "a.ts");
  assert.equal(item(first).timelineItem.detail.after, "新内容");
  assert.match(item(first).timelineItem.detail.before, /已省略/);
  assert.doesNotMatch(JSON.stringify(first), /never-display/);
  assert.ok(Buffer.byteLength(JSON.stringify(first)) < 100 * 1024);
  const progress = router.consume({ type: "tool_progress", parent_tool_use_id: "spawn-a", tool_use_id: "t", elapsed_time_seconds: 12 }, "turn");
  assert.equal(item(progress).timelineItem.elapsedSeconds, 12);
  const wrong = router.consume({ type: "user", parent_tool_use_id: "spawn-b", message: { content: [
    { type: "tool_result", tool_use_id: "t", content: "其他任务" },
  ] } }, "turn");
  assert.equal(wrong.outputs.length, 0);
  const failed = router.consume({ type: "user", parent_tool_use_id: "spawn-a", message: { content: [
    { type: "tool_result", tool_use_id: "t", content: "权限不足", is_error: true },
  ] } }, "turn");
  assert.equal(item(failed).timelineItem.error, "权限不足");
  const late = router.consume({ type: "user", parent_tool_use_id: "spawn-a", message: { content: [
    { type: "tool_result", tool_use_id: "t", content: "后台已启动", tool_use_result: { backgroundTaskId: "b" } },
  ] } }, "turn");
  assert.equal(late.outputs.length, 0);
});
