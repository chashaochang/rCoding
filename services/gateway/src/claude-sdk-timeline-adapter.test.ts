import test from "node:test";
import assert from "node:assert/strict";
import {
  ClaudeSdkTimelineAdapter,
  type ClaudeTimelineContext,
} from "./claude-sdk-timeline-adapter.js";
import type {
  AgentRuntimeEvent,
  TimelineMutation,
} from "./agent-runtime-event.js";
import { AgentTimelineProjector } from "./agent-timeline-projector.js";

const context: ClaudeTimelineContext = {
  sessionId: "gateway-session",
  providerSessionId: "claude-session",
  turnId: "turn-1",
  receivedAt: "2026-09-07T00:00:00.000Z",
};

function translateAll(messages: unknown[]): AgentRuntimeEvent[] {
  const adapter = new ClaudeSdkTimelineAdapter();
  return messages.flatMap((message) => adapter.translate(message, context));
}

function mutations(events: AgentRuntimeEvent[]): TimelineMutation[] {
  return events.flatMap((event) => event.type === "timeline" ? [event.mutation] : []);
}

test("Claude 压缩状态原位更新、重复幂等，空状态不充当完成", () => {
  const adapter = new ClaudeSdkTimelineAdapter();
  const start = { type: "system", subtype: "status", status: "compacting", uuid: "compact-start" };
  const running = mutations(adapter.translate(start, context));
  assert.equal(running.length, 1);
  assert.ok(running[0]?.operation === "create" && running[0].item.kind === "compaction");
  assert.equal(running[0].item.status, "running");
  assert.deepEqual(adapter.translate({ type: "system", subtype: "status", status: null, uuid: "clear" }, context), []);
  const boundary = { type: "system", subtype: "compact_boundary", uuid: "boundary",
    compact_metadata: { trigger: "auto", pre_tokens: 180000, post_tokens: 40000 } };
  const completed = mutations(adapter.translate(boundary, context));
  assert.equal(completed[0]?.itemId, running[0].itemId);
  assert.ok(completed[0]?.operation === "complete" && completed[0].patch.kind === "compaction");
  assert.equal(completed[0].patch.status, "completed");
  assert.equal(completed[0].patch.trigger, "auto");
  assert.match(completed[0].patch.summary ?? "", /180000.*40000/);
  assert.deepEqual(adapter.translate(boundary, context), []);
  assert.deepEqual(adapter.translate(start, context), []);
  assert.deepEqual(adapter.translate({ type: "system", subtype: "status", status: null, compact_result: "success", uuid: "success" }, context), []);
});

test("Claude 压缩失败和中断结束同一条记录，后续压缩使用新身份", () => {
  const adapter = new ClaudeSdkTimelineAdapter();
  const start = (id: string) => ({ type: "system", subtype: "status", status: "compacting", uuid: id });
  const first = mutations(adapter.translate(start("first"), context))[0];
  const failed = mutations(adapter.translate({ type: "system", subtype: "status", compact_result: "failed", compact_error: "upstream timeout", uuid: "failed" }, context))[0];
  assert.equal(failed?.itemId, first?.itemId);
  assert.ok(failed?.operation === "complete" && failed.patch.kind === "compaction");
  assert.equal(failed.patch.status, "failed");
  assert.equal(failed.patch.error, "upstream timeout");
  const second = mutations(adapter.translate(start("second"), context))[0];
  assert.notEqual(second?.itemId, first?.itemId);
  const interrupted = mutations(adapter.finalizeTurn(context, "failed"))[0];
  assert.equal(interrupted?.itemId, second?.itemId);
  assert.ok(interrupted?.operation === "complete" && interrupted.patch.kind === "compaction");
  assert.equal(interrupted.patch.status, "cancelled");
  assert.deepEqual(adapter.finalizeTurn(context, "failed"), []);
});

test("Claude success 先到时边界元数据补回原条目，连续无开始的历史压缩各自保留", () => {
  const adapter = new ClaudeSdkTimelineAdapter();
  const projector = new AgentTimelineProjector();
  const boundary = (uuid: string) => ({ type: "system", subtype: "compact_boundary", uuid,
    compact_metadata: { trigger: "manual", pre_tokens: 1000 } });
  const events = [
    { type: "system", subtype: "status", status: "compacting", uuid: "start" },
    { type: "system", subtype: "status", compact_result: "success", uuid: "success" },
    boundary("boundary-1"), boundary("boundary-2"),
  ].flatMap((raw) => adapter.translate(raw, context));
  const items = mutations(events);
  assert.equal(items.filter((m) => m.operation === "create").length, 2);
  for (const event of events) assert.equal(projector.apply(event).accepted, true);
  const first = projector.get(items[0]!.itemId);
  assert.ok(first?.kind === "compaction");
  assert.equal(first.status, "completed");
  assert.equal(first.trigger, "manual");
  assert.match(first.summary, /1000/);
});

test("Claude 多块 text 和 thinking 使用独立稳定条目且不泄露签名", () => {
  const events = translateAll([
    {
      type: "stream_event",
      uuid: "stream-message-start",
      session_id: "claude-session",
      event: { type: "message_start", message: { id: "message-1" } },
    },
    {
      type: "stream_event",
      uuid: "stream-thinking-start",
      session_id: "claude-session",
      event: {
        type: "content_block_start",
        index: 0,
        content_block: { type: "thinking", thinking: "" },
      },
    },
    {
      type: "stream_event",
      uuid: "stream-thinking-delta",
      session_id: "claude-session",
      event: {
        type: "content_block_delta",
        index: 0,
        delta: { type: "thinking_delta", thinking: "正在分析" },
      },
    },
    {
      type: "assistant",
      uuid: "assistant-thinking",
      session_id: "claude-session",
      message: {
        id: "message-1",
        content: [{ type: "thinking", thinking: "正在分析完整内容", signature: "hidden-signature" }],
      },
    },
    {
      type: "stream_event",
      uuid: "stream-text-start",
      session_id: "claude-session",
      event: {
        type: "content_block_start",
        index: 1,
        content_block: { type: "text", text: "" },
      },
    },
    {
      type: "stream_event",
      uuid: "stream-text-delta",
      session_id: "claude-session",
      event: {
        type: "content_block_delta",
        index: 1,
        delta: { type: "text_delta", text: "最终答案" },
      },
    },
    {
      type: "assistant",
      uuid: "assistant-text",
      session_id: "claude-session",
      message: {
        id: "message-1",
        content: [{ type: "text", text: "最终答案完整内容" }],
      },
    },
    {
      type: "assistant",
      uuid: "assistant-redacted",
      session_id: "claude-session",
      message: {
        id: "message-1",
        content: [{ type: "redacted_thinking", data: "encrypted-thinking" }],
      },
    },
  ]);
  const timeline = mutations(events);
  const creates = timeline.filter((item) => item.operation === "create");
  const reasoningCreates = creates.filter(
    (item) => item.operation === "create" && item.item.kind === "reasoning",
  );
  const messageCreates = creates.filter(
    (item) => item.operation === "create" && item.item.kind === "assistant-message",
  );
  const completes = timeline.filter((item) => item.operation === "complete");

  assert.equal(reasoningCreates.length, 2);
  assert.equal(messageCreates.length, 1);
  assert.notEqual(reasoningCreates[0]?.itemId, messageCreates[0]?.itemId);
  assert.ok(timeline.some(
    (item) => item.operation === "append"
      && item.itemId === reasoningCreates[0]?.itemId
      && item.delta === "正在分析",
  ));
  assert.ok(completes.some(
    (item) => item.operation === "complete"
      && item.itemId === reasoningCreates[0]?.itemId
      && item.patch.kind === "reasoning"
      && item.patch.text === "正在分析完整内容",
  ));
  assert.ok(completes.some(
    (item) => item.operation === "complete"
      && item.itemId === messageCreates[0]?.itemId
      && item.patch.kind === "assistant-message"
      && item.patch.text === "最终答案完整内容",
  ));
  assert.doesNotMatch(JSON.stringify(events), /hidden-signature|encrypted-thinking/);
  assert.match(JSON.stringify(events), /未由 Provider 提供正文/);
});

test("Claude tool_use 参数和 tool_result 归并到同一工具卡", () => {
  const events = translateAll([
    {
      type: "assistant",
      uuid: "assistant-tool",
      session_id: "claude-session",
      message: {
        id: "message-tools",
        content: [{
          type: "tool_use",
          id: "tool-1",
          name: "Bash",
          input: {
            command: "npm test",
            cwd: "/workspace",
            apiKey: "secret-key",
          },
        }],
      },
    },
    {
      type: "tool_progress",
      uuid: "tool-progress",
      session_id: "claude-session",
      tool_use_id: "tool-1",
      tool_name: "Bash",
      parent_tool_use_id: null,
      elapsed_time_seconds: 1.25,
    },
    {
      type: "user",
      uuid: "tool-result",
      session_id: "claude-session",
      message: {
        role: "user",
        content: [{
          type: "tool_result",
          tool_use_id: "tool-1",
          content: "全部通过",
          is_error: false,
        }],
      },
      tool_use_result: {
        stdout: "全部通过",
        stderr: "",
        exitCode: 0,
        authorization: "Bearer secret",
      },
    },
  ]);
  const timeline = mutations(events);
  const created = timeline.find(
    (item) => item.operation === "create" && item.item.kind === "tool-call",
  );
  const completed = timeline.find(
    (item) => item.operation === "complete" && item.itemId === created?.itemId,
  );

  assert.ok(created?.operation === "create" && created.item.kind === "tool-call");
  assert.equal(created.item.callId, "tool-1");
  assert.deepEqual(created.item.detail, {
    type: "shell",
    command: "npm test",
    cwd: "/workspace",
  });
  assert.ok(timeline.some(
    (item) => item.operation === "patch"
      && item.itemId === created.itemId
      && item.patch.kind === "tool-call"
      && item.patch.elapsedSeconds === 1.25,
  ));
  assert.ok(completed?.operation === "complete" && completed.patch.kind === "tool-call");
  assert.equal(completed.patch.status, "completed");
  assert.deepEqual(completed.patch.detail, {
    type: "shell",
    command: "npm test",
    cwd: "/workspace",
    output: "全部通过",
    exitCode: 0,
  });
  assert.doesNotMatch(JSON.stringify(events), /secret-key|Bearer secret/);
});

test("Claude 流式工具 JSON 参数在 block stop 时形成类型化详情", () => {
  const events = translateAll([
    {
      type: "stream_event",
      uuid: "message-start",
      event: { type: "message_start", message: { id: "message-2" } },
    },
    {
      type: "stream_event",
      uuid: "tool-start",
      event: {
        type: "content_block_start",
        index: 2,
        content_block: { type: "tool_use", id: "tool-stream", name: "Read", input: {} },
      },
    },
    {
      type: "stream_event",
      uuid: "tool-delta-1",
      event: {
        type: "content_block_delta",
        index: 2,
        delta: { type: "input_json_delta", partial_json: "{\"file_path\":\"README" },
      },
    },
    {
      type: "stream_event",
      uuid: "tool-delta-2",
      event: {
        type: "content_block_delta",
        index: 2,
        delta: { type: "input_json_delta", partial_json: ".md\",\"limit\":20}" },
      },
    },
    {
      type: "stream_event",
      uuid: "tool-stop",
      event: { type: "content_block_stop", index: 2 },
    },
  ]);
  const timeline = mutations(events);
  const created = timeline.find((item) => item.operation === "create");
  const patched = timeline.find(
    (item) => item.operation === "patch"
      && item.itemId === created?.itemId
      && item.patch.kind === "tool-call"
      && item.patch.detail?.type === "read",
  );

  assert.ok(patched?.operation === "patch" && patched.patch.kind === "tool-call");
  assert.deepEqual(patched.patch.detail, {
    type: "read",
    path: "README.md",
    startLine: 1,
    endLine: 20,
  });
});

test("Claude 文件、任务、Hook 和本地命令形成可归并工具条目", () => {
  const events = translateAll([
    {
      type: "system",
      subtype: "files_persisted",
      uuid: "files-1",
      files: [{ filename: "src/a.ts", file_id: "file-a" }],
      failed: [{ filename: "src/b.ts", error: "只读" }],
    },
    {
      type: "system",
      subtype: "task_started",
      uuid: "task-start",
      task_id: "task-1",
      description: "检查测试",
      subagent_type: "Explore",
    },
    {
      type: "system",
      subtype: "task_progress",
      uuid: "task-progress",
      task_id: "task-1",
      description: "检查测试",
      summary: "已完成一半",
      usage: { total_tokens: 100, tool_uses: 2, duration_ms: 500 },
      last_tool_name: "Read",
    },
    {
      type: "system",
      subtype: "task_notification",
      uuid: "task-done",
      task_id: "task-1",
      status: "completed",
      output_file: "",
      summary: "测试正常",
    },
    {
      type: "system",
      subtype: "hook_started",
      uuid: "hook-start",
      hook_id: "hook-1",
      hook_name: "lint",
      hook_event: "PostToolUse",
    },
    {
      type: "system",
      subtype: "hook_progress",
      uuid: "hook-progress",
      hook_id: "hook-1",
      hook_name: "lint",
      hook_event: "PostToolUse",
      stdout: "checking",
      stderr: "",
      output: "checking",
    },
    {
      type: "system",
      subtype: "hook_response",
      uuid: "hook-done",
      hook_id: "hook-1",
      hook_name: "lint",
      hook_event: "PostToolUse",
      stdout: "ok",
      stderr: "",
      output: "ok",
      exit_code: 0,
      outcome: "success",
    },
    {
      type: "system",
      subtype: "local_command_output",
      uuid: "local-1",
      content: "本地命令输出",
    },
  ]);
  const timeline = mutations(events);

  assert.ok(timeline.some(
    (item) => item.operation === "create"
      && item.item.kind === "tool-call"
      && item.item.detail.type === "file-change"
      && item.item.detail.changes.length === 2,
  ));
  const taskCreate = timeline.find(
    (item) => item.operation === "create"
      && item.item.kind === "tool-call"
      && item.item.callId === "task:task-1",
  );
  assert.ok(taskCreate);
  assert.ok(timeline.some(
    (item) => item.operation === "complete"
      && item.itemId === taskCreate?.itemId
      && item.patch.kind === "tool-call"
      && item.patch.status === "completed",
  ));
  const hookCreate = timeline.find(
    (item) => item.operation === "create"
      && item.item.kind === "tool-call"
      && item.item.callId === "hook:hook-1",
  );
  assert.ok(hookCreate);
  assert.ok(timeline.some(
    (item) => item.operation === "complete"
      && item.itemId === hookCreate?.itemId
      && item.patch.kind === "tool-call"
      && item.patch.status === "completed",
  ));
  assert.ok(timeline.some(
    (item) => item.operation === "create"
      && item.item.kind === "tool-call"
      && item.item.callId === "local:local-1"
      && item.item.detail.type === "plain-text"
      && item.item.detail.text === "本地命令输出",
  ));
});

test("Claude 关键系统状态可见而 ambient 任务保持隐藏", () => {
  const events = translateAll([
    {
      type: "system",
      subtype: "task_started",
      uuid: "ambient-task",
      task_id: "ambient-1",
      description: "watcher",
      ambient: true,
    },
    {
      type: "system",
      subtype: "api_retry",
      uuid: "retry-1",
      attempt: 2,
      max_retries: 3,
      retry_delay_ms: 1000,
      error_status: 529,
      error: "overloaded",
    },
    {
      type: "rate_limit_event",
      uuid: "rate-1",
      rate_limit_info: { status: "allowed_warning", utilization: 0.9 },
    },
    {
      type: "system",
      subtype: "permission_denied",
      uuid: "deny-1",
      tool_name: "Bash",
      tool_use_id: "denied-tool",
      message: "策略拒绝",
    },
    {
      type: "system",
      subtype: "compact_boundary",
      uuid: "compact-1",
      compact_metadata: { trigger: "auto", pre_tokens: 180000, post_tokens: 40000 },
    },
  ]);
  const timeline = mutations(events);

  assert.doesNotMatch(JSON.stringify(events), /ambient-1|watcher/);
  assert.ok(timeline.some(
    (item) => item.operation === "create"
      && item.item.kind === "notification"
      && item.item.code === "claude_api_retry",
  ));
  assert.ok(timeline.some(
    (item) => item.operation === "create"
      && item.item.kind === "notification"
      && item.item.code === "claude_rate_limit",
  ));
  assert.ok(timeline.some(
    (item) => item.operation === "create"
      && item.item.kind === "tool-call"
      && item.item.callId === "denied-tool"
      && item.item.status === "failed",
  ));
  assert.ok(timeline.some(
    (item) => item.operation === "create"
      && item.item.kind === "compaction",
  ));
});

test("Claude 乱序任务终态会补建可独立显示的工具条目", () => {
  const events = translateAll([
    {
      type: "system",
      subtype: "task_notification",
      uuid: "orphan-task-done",
      task_id: "task-orphan",
      status: "failed",
      output_file: "",
      summary: "子任务进程退出",
    },
  ]);
  const created = mutations(events).find(
    (item) => item.operation === "create" && item.item.kind === "tool-call",
  );

  assert.ok(created?.operation === "create" && created.item.kind === "tool-call");
  assert.equal(created.item.callId, "task:task-orphan");
  assert.equal(created.item.status, "failed");
  assert.equal(created.item.error, "子任务进程退出");
});

test("Claude result 生成 usage、最终补偿文本和 turn 终态", () => {
  const events = translateAll([
    {
      type: "result",
      subtype: "success",
      uuid: "result-1",
      session_id: "claude-session",
      is_error: false,
      result: "最终补偿文本",
      usage: {
        input_tokens: 100,
        cache_read_input_tokens: 20,
        output_tokens: 30,
      },
      modelUsage: {
        "claude-sonnet": { contextWindow: 200000 },
      },
    },
  ]);

  assert.ok(events.some(
    (event) => event.type === "usage-updated"
      && event.usage.totalTokens === 130
      && event.usage.cachedInputTokens === 20
      && event.usage.modelContextWindow === 200000,
  ));
  assert.ok(events.some((event) => event.type === "turn-completed"));
  assert.ok(mutations(events).some(
    (item) => item.operation === "complete"
      && item.patch.kind === "assistant-message"
      && item.patch.text === "最终补偿文本",
  ));
});

function assistantToolUse(id: string, name: string, input: Record<string, unknown>) {
  return {
    type: "assistant",
    uuid: `assistant-${id}`,
    session_id: "claude-session",
    message: {
      id: `message-${id}`,
      content: [{ type: "tool_use", id, name, input }],
    },
  };
}

function userToolResult(id: string, content: string, toolUseResult?: unknown, isError = false) {
  return {
    type: "user",
    uuid: `result-${id}`,
    session_id: "claude-session",
    message: {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: id, content, is_error: isError }],
    },
    ...(toolUseResult === undefined ? {} : { tool_use_result: toolUseResult }),
  };
}

test("Claude 心跳进度归并到原工具卡且不新建空工具卡", () => {
  const events = translateAll([
    assistantToolUse("agent-1", "Agent", {
      description: "调研",
      prompt: "查找配置",
      subagent_type: "Explore",
    }),
    {
      type: "tool_progress",
      uuid: "heartbeat-0",
      session_id: "claude-session",
      tool_use_id: "agent-1-heartbeat-0",
      tool_name: "Agent",
      parent_tool_use_id: null,
      elapsed_time_seconds: 30,
      heartbeat: true,
    },
    {
      type: "tool_progress",
      uuid: "unknown-progress",
      session_id: "claude-session",
      tool_use_id: "never-seen",
      tool_name: "Bash",
      parent_tool_use_id: null,
      elapsed_time_seconds: 3,
    },
  ]);
  const timeline = mutations(events);
  const creates = timeline.filter(
    (item) => item.operation === "create" && item.item.kind === "tool-call",
  );
  assert.equal(creates.length, 1);
  assert.ok(creates[0]?.operation === "create" && creates[0].item.kind === "tool-call");
  assert.equal(creates[0].item.callId, "agent-1");
  assert.deepEqual(creates[0].item.detail, {
    type: "subagent",
    agentType: "Explore",
    task: "调研",
  });
  assert.ok(timeline.some(
    (item) => item.operation === "patch"
      && item.itemId === creates[0]?.itemId
      && item.patch.kind === "tool-call"
      && item.patch.elapsedSeconds === 30,
  ));
});

test("Claude 轮次结束时收尾仍在运行的工具，已完成的不重复收尾", () => {
  const adapter = new ClaudeSdkTimelineAdapter();
  for (const message of [
    assistantToolUse("bash-done", "Bash", { command: "ls" }),
    userToolResult("bash-done", "a.txt"),
    assistantToolUse("bash-hang", "Bash", { command: "sleep 100" }),
  ]) {
    adapter.translate(message, context);
  }
  const finalized = mutations(adapter.finalizeTurn(context, "cancelled"));
  assert.equal(finalized.length, 1);
  assert.ok(finalized[0]?.operation === "complete" && finalized[0].patch.kind === "tool-call");
  assert.equal(finalized[0].patch.status, "cancelled");
  assert.match(finalized[0].patch.error ?? "", /未返回结果/);
  assert.deepEqual(mutations(adapter.finalizeTurn(context, "cancelled")), []);
  assert.deepEqual(
    adapter.finalizeTurn({ ...context, turnId: "unknown-turn" }, "completed"),
    [],
  );
});

test("Claude tool_use_summary 不覆盖已有结果的工具卡", () => {
  const events = translateAll([
    assistantToolUse("read-1", "Read", { file_path: "/w/a.ts" }),
    userToolResult("read-1", "     1\tconst a = 1;", {
      type: "text",
      file: { filePath: "/w/a.ts", content: "const a = 1;", numLines: 1, startLine: 1, totalLines: 1 },
    }),
    {
      type: "tool_use_summary",
      uuid: "summary-1",
      session_id: "claude-session",
      summary: "Read a.ts",
      preceding_tool_use_ids: ["read-1"],
    },
  ]);
  const timeline = mutations(events);
  const completes = timeline.filter((item) => item.operation === "complete");
  assert.equal(completes.length, 1);
  assert.ok(completes[0]?.operation === "complete" && completes[0].patch.kind === "tool-call");
  assert.deepEqual(completes[0].patch.detail, {
    type: "read",
    path: "/w/a.ts",
    content: "const a = 1;",
  });
});

test("Claude Edit 结构化补丁形成 diff，内置协作工具形成中文摘要", () => {
  const events = translateAll([
    assistantToolUse("edit-1", "Edit", {
      file_path: "/w/a.ts",
      old_string: "a = 1",
      new_string: "a = 2",
    }),
    userToolResult("edit-1", "The file has been updated.", {
      filePath: "/w/a.ts",
      oldString: "a = 1",
      newString: "a = 2",
      structuredPatch: [{
        oldStart: 1,
        oldLines: 1,
        newStart: 1,
        newLines: 1,
        lines: ["-const a = 1;", "+const a = 2;"],
      }],
    }),
    assistantToolUse("todo-1", "TodoWrite", {
      todos: [
        { content: "读代码", status: "completed", activeForm: "正在读代码" },
        { content: "改代码", status: "in_progress", activeForm: "正在改代码" },
        { content: "跑测试", status: "pending", activeForm: "正在跑测试" },
      ],
    }),
    userToolResult("todo-1", "Todos have been modified successfully."),
    assistantToolUse("ask-1", "AskUserQuestion", {
      questions: [{
        question: "用哪个方案？",
        header: "方案",
        options: [{ label: "A", description: "a" }, { label: "B", description: "b" }],
      }],
    }),
    userToolResult("ask-1", "User answered: A"),
  ]);
  const completed = new Map(
    mutations(events)
      .filter((item) => item.operation === "complete")
      .map((item) => [item.itemId, item]),
  );
  const details = [...completed.values()].map((item) => (
    item.operation === "complete" && item.patch.kind === "tool-call" ? item.patch.detail : undefined
  ));
  assert.deepEqual(details[0], {
    type: "edit",
    path: "/w/a.ts",
    before: "a = 1",
    after: "a = 2",
    diff: "@@ -1,1 +1,1 @@\n-const a = 1;\n+const a = 2;",
  });
  assert.deepEqual(details[1], {
    type: "plain-text",
    text: "待办清单\n[x] 读代码\n[进行中] 正在改代码\n[ ] 跑测试",
  });
  assert.deepEqual(details[2], {
    type: "plain-text",
    text: "问题：用哪个方案？\n选项：A / B\n\n结果：\nUser answered: A",
  });
});
