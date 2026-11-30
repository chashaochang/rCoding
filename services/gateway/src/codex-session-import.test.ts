import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ClaudeSessionImportService } from "./claude-session-import.js";
import {
  CodexSessionImportService,
  trimReplayEventsToRecentRounds,
} from "./codex-session-import.js";
import type { ServerMessage } from "./protocol.js";

test("异步提问原生项与工具参数恢复为同一卡片且不混进命令输出", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "codex-question-import-"));
  const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const questions = [{ title: "使用平台？", options: ["电脑", "手机"] }];
  try {
    const records = [
      { type: "session_meta", payload: { id, cwd: "/tmp" } },
      { type: "event_msg", payload: { type: "user_message", message: "开始任务" } },
      { type: "response_item", payload: { type: "function_call", name: "request_user_input_async", call_id: "call-q",
        arguments: JSON.stringify({ questions }), internal_chat_message_metadata_passthrough: { turn_id: "turn-q" } } },
      { type: "event_msg", payload: { type: "item_completed", turn_id: "turn-q", item: {
        type: "AgentMessage", id: "call-q", content: [{ type: "Text", text: "使用平台？" }], delivery: "async", questions } } },
      { type: "response_item", payload: { type: "function_call_output", call_id: "call-q", output: '{"accepted":true}' } },
    ].map((r) => JSON.stringify({ timestamp: "2026-10-16T00:00:00Z", ...r })).join("\n") + "\n";
    await fs.writeFile(path.join(root, "rollout-" + id + ".jsonl"), records);
    const replay = await new CodexSessionImportService(root).loadReplayByThreadId(id);
    const items = replay!.events.filter((e) => e.type === "session-output");
    const questionItems = items.filter((e) => (e.payload.jsonPayload as any)?.item?.delivery === "async");
    assert.equal(questionItems.length, 1);
    assert.equal((questionItems[0].payload.jsonPayload as any).turnId, "turn-q");
    assert.deepEqual((questionItems[0].payload.jsonPayload as any).item.questions, questions);
    assert.equal(items.some((e) => (e.payload.jsonPayload as any)?.item?.type === "commandExecution"), false);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test("多根归档覆盖六十五个私有目录和旧目录且拒绝上限外扫描", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "codex-archive-roots-limit-"));
  try {
    const roots = Array.from({ length: 67 }, (_, index) => path.join(directory, `root-${index}`));
    const legacyId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const ignoredId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const legacyArchive = path.join(roots[65], `rollout-${legacyId}.jsonl`);
    await fs.mkdir(roots[65]);
    await fs.mkdir(roots[66]);
    await fs.writeFile(legacyArchive, "{}\n");
    await fs.writeFile(path.join(roots[66], `rollout-${ignoredId}.jsonl`), "{}\n");
    const service = new CodexSessionImportService(() => roots);
    assert.equal(await service.findArchivePathByThreadId(legacyId), legacyArchive);
    assert.equal(await service.findArchivePathByThreadId(ignoredId), undefined);
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});

test("trimReplayEventsToRecentRounds 只保留最近轮次", () => {
  const events = [
    {
      type: "session-output",
      sessionId: "t1",
      timestamp: "2026-05-20T00:00:00.000Z",
      payload: { sessionId: "t1", stream: "event", chunk: "a" },
    },
    {
      type: "session-user-input",
      sessionId: "t1",
      timestamp: "2026-05-20T00:01:00.000Z",
      payload: { sessionId: "t1", prompt: "r2" },
    },
    {
      type: "session-output",
      sessionId: "t1",
      timestamp: "2026-05-20T00:02:00.000Z",
      payload: { sessionId: "t1", stream: "event", chunk: "b" },
    },
    {
      type: "session-user-input",
      sessionId: "t1",
      timestamp: "2026-05-20T00:03:00.000Z",
      payload: { sessionId: "t1", prompt: "r3" },
    },
    {
      type: "session-output",
      sessionId: "t1",
      timestamp: "2026-05-20T00:04:00.000Z",
      payload: { sessionId: "t1", stream: "event", chunk: "c" },
    },
  ] as never[];

  const trimmed = trimReplayEventsToRecentRounds(events, 2);
  assert.equal(trimmed[0]?.type, "session-user-input");
  assert.equal((trimmed[0]?.payload as { prompt: string }).prompt, "r2");
  assert.equal(trimmed.length, 4);
});

test("CodexSessionImportService 解析本地 jsonl 并映射主要历史", async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-import-"));
  const sessionsRoot = path.join(tempRoot, "sessions", "2026", "05", "20");
  await fs.mkdir(sessionsRoot, { recursive: true });

  const threadId = "11111111-1111-1111-1111-111111111111";
  const filePath = path.join(sessionsRoot, `rollout-2026-05-20T00-00-00-${threadId}.jsonl`);
  await fs.writeFile(
    filePath,
    [
      JSON.stringify({
        timestamp: "2026-05-20T00:00:00.000Z",
        type: "session_meta",
        payload: {
          id: threadId,
          cwd: "/data/project",
          model_provider: "openclaw",
        },
      }),
      JSON.stringify({
        timestamp: "2026-05-20T00:00:00.500Z",
        type: "turn_context",
        payload: {
          model: "gpt-5.4",
          collaboration_mode: {
            settings: {
              model: "gpt-5.4",
            },
          },
        },
      }),
      JSON.stringify({
        timestamp: "2026-05-20T00:00:01.000Z",
        type: "event_msg",
        payload: {
          type: "user_message",
          message: "第一轮问题",
        },
      }),
      JSON.stringify({
        timestamp: "2026-05-20T00:00:02.000Z",
        type: "event_msg",
        payload: {
          type: "agent_message",
          message: "第一轮回答",
        },
      }),
      JSON.stringify({
        timestamp: "2026-05-20T00:00:03.000Z",
        type: "response_item",
        payload: {
          type: "function_call",
          name: "exec_command",
          call_id: "call-1",
          arguments: JSON.stringify({
            cmd: "pwd",
          }),
        },
      }),
      JSON.stringify({
        timestamp: "2026-05-20T00:00:04.000Z",
        type: "response_item",
        payload: {
          type: "function_call_output",
          call_id: "call-1",
          output: "/data/project",
        },
      }),
      JSON.stringify({
        timestamp: "2026-05-20T00:00:05.000Z",
        type: "event_msg",
        payload: {
          type: "user_message",
          message: "第二轮问题",
        },
      }),
      "",
    ].join("\n"),
    "utf-8",
  );

  const service = new CodexSessionImportService(path.join(tempRoot, "sessions"));
  const replay = await service.loadReplayByThreadId(threadId);

  assert.ok(replay);
  assert.equal(replay?.prompt, "第一轮问题");
  assert.equal(replay?.workspacePath, "/data/project");
  assert.equal(replay?.modelLabel, "gpt-5.4");
  assert.equal(replay?.modelProvider, "openclaw");
  assert.equal(replay?.events[0]?.type, "session-user-input");
  assert.equal(replay?.events[1]?.type, "session-output");
  assert.equal(replay?.events[2]?.type, "session-output");
  assert.equal(replay?.events[3]?.type, "session-user-input");
  assert.equal(replay?.events.at(-1)?.type, "session-finished");

  const metadata = await service.loadMetadataByThreadId(threadId);
  assert.equal(metadata?.modelLabel, "gpt-5.4");
  assert.equal(metadata?.modelProvider, "openclaw");
});

test("CodexSessionImportService 解析 Codex 0.150 item_completed 完整历史", async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-new-archive-"));
  const sessionsRoot = path.join(tempRoot, "sessions", "2026", "09", "01");
  await fs.mkdir(sessionsRoot, { recursive: true });

  const threadId = "01a05319-b7a3-7ea1-82c5-66ae4c96a457";
  const filePath = path.join(
    sessionsRoot,
    `rollout-2026-09-01T10-00-00-${threadId}.jsonl`,
  );
  await fs.writeFile(
    filePath,
    [
      JSON.stringify({
        timestamp: "2026-09-01T10:00:00.000Z",
        type: "session_meta",
        payload: {
          id: threadId,
          cwd: "/data/project",
          model_provider: "openclaw",
          cli_version: "0.150.1",
        },
      }),
      JSON.stringify({
        timestamp: "2026-09-01T10:00:00.200Z",
        type: "response_item",
        payload: {
          type: "message",
          id: "injected-agents",
          role: "user",
          content: [{
            type: "input_text",
            text: "# AGENTS.md instructions for /data/project\n\n<INSTRUCTIONS>\n内部规则\n</INSTRUCTIONS>\n\n<environment_context>\n  <cwd>/data/project</cwd>\n</environment_context>",
          }],
        },
      }),
      JSON.stringify({
        timestamp: "2026-09-01T10:00:00.300Z",
        type: "response_item",
        payload: {
          type: "message",
          id: "injected-environment",
          role: "user",
          content: [{
            type: "input_text",
            text: "<environment_context>\n  <current_date>2026-09-01</current_date>\n</environment_context>",
          }],
        },
      }),
      JSON.stringify({
        timestamp: "2026-09-01T10:00:01.000Z",
        type: "event_msg",
        payload: {
          type: "item_completed",
          item: {
            type: "UserMessage",
            id: "user-item-1",
            content: [{ type: "text", text: "检查完整导入" }],
          },
        },
      }),
      JSON.stringify({
        timestamp: "2026-09-01T10:00:02.000Z",
        type: "response_item",
        payload: {
          type: "message",
          id: "agent-item-1",
          role: "assistant",
          content: [{ type: "output_text", text: "开始检查" }],
        },
      }),
      JSON.stringify({
        timestamp: "2026-09-01T10:00:02.000Z",
        type: "event_msg",
        payload: {
          type: "item_completed",
          item: {
            type: "AgentMessage",
            id: "agent-item-1",
            content: [{ type: "Text", text: "开始检查" }],
            phase: "commentary",
          },
        },
      }),
      JSON.stringify({
        timestamp: "2026-09-01T10:00:03.000Z",
        type: "response_item",
        payload: {
          type: "custom_tool_call",
          id: "tool-item-1",
          call_id: "call-tool-1",
          name: "exec",
          input: "const r = await tools.exec_command({cmd: 'pwd'}); text(r.output);",
        },
      }),
      JSON.stringify({
        timestamp: "2026-09-01T10:00:04.000Z",
        type: "response_item",
        payload: {
          type: "custom_tool_call_output",
          call_id: "call-tool-1",
          output: [
            { type: "input_text", text: "Script completed\n" },
            { type: "input_text", text: "Output:\n/data/project\n" },
          ],
        },
      }),
      JSON.stringify({
        timestamp: "2026-09-01T10:00:05.000Z",
        type: "event_msg",
        payload: {
          type: "item_completed",
          item: {
            type: "CommandExecution",
            id: "command-item-1",
            command: ["/bin/bash", "-lc", "pwd"],
            cwd: "file:///data/project",
            status: "completed",
            stdout: "/data/project\n",
            stderr: "",
            exit_code: 0,
          },
        },
      }),
      JSON.stringify({
        timestamp: "2026-09-01T10:00:06.000Z",
        type: "event_msg",
        payload: {
          type: "item_completed",
          item: {
            type: "FileChange",
            id: "file-item-1",
            status: "completed",
            changes: {
              "/data/project/readme.md": {
                type: "add",
                content: "完整内容",
              },
            },
          },
        },
      }),
      JSON.stringify({
        timestamp: "2026-09-01T10:00:07.000Z",
        type: "event_msg",
        payload: {
          type: "item_completed",
          item: {
            type: "Reasoning",
            id: "reasoning-item-1",
            summary_text: ["核对导入事件"],
            raw_content: ["encrypted"],
          },
        },
      }),
      JSON.stringify({
        timestamp: "2026-09-01T10:00:08.000Z",
        type: "event_msg",
        payload: {
          type: "item_completed",
          item: {
            type: "ContextCompaction",
            id: "compact-item-1",
          },
        },
      }),
      "",
    ].join("\n"),
    "utf-8",
  );

  const service = new CodexSessionImportService(path.join(tempRoot, "sessions"));
  const replay = await service.loadReplayByThreadId(threadId);
  const outputItems = replay?.events.flatMap((event) => {
    if (event.type !== "session-output") {
      return [];
    }
    const item = (event.payload.jsonPayload as { item?: Record<string, unknown> } | undefined)?.item;
    return item ? [item] : [];
  }) ?? [];

  assert.equal(replay?.prompt, "检查完整导入");
  assert.equal(replay?.title, "检查完整导入");
  assert.equal(replay?.latestPrompt, "检查完整导入");
  assert.equal(
    replay?.events.filter((event) => event.type === "session-user-input").length,
    1,
  );
  assert.equal(
    outputItems.filter((item) => item.type === "agentMessage").length,
    1,
  );
  const commands = outputItems.filter((item) => item.type === "commandExecution");
  assert.equal(commands.length, 2);
  assert.match(String(commands[0]?.aggregatedOutput), /\/data\/project/);
  assert.match(String(commands[1]?.aggregatedOutput), /\/data\/project/);
  assert.ok(outputItems.some((item) => item.type === "fileChange"));
  assert.ok(outputItems.some((item) => item.type === "reasoning"));
  assert.equal(
    (outputItems.find((item) => item.type === "reasoning")?.summary as string[])[0],
    "核对导入事件",
  );
  assert.ok(outputItems.some((item) => item.type === "contextCompaction"));
  assert.equal(JSON.stringify(outputItems).includes("encrypted"), false);
});

test("CodexSessionImportService 会恢复 spawn_agent 与 close_agent 状态", async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-subagent-replay-"));
  const sessionsRoot = path.join(tempRoot, "sessions", "2026", "07", "21");
  await fs.mkdir(sessionsRoot, { recursive: true });

  const threadId = "77777777-7777-4777-8777-777777777777";
  const filePath = path.join(
    sessionsRoot,
    `rollout-2026-07-21T10-00-00-${threadId}.jsonl`,
  );
  await fs.writeFile(
    filePath,
    [
      JSON.stringify({
        timestamp: "2026-07-21T10:00:00.000Z",
        type: "session_meta",
        payload: { id: threadId, cwd: "/data/project" },
      }),
      JSON.stringify({
        timestamp: "2026-07-21T10:00:01.000Z",
        type: "response_item",
        payload: {
          type: "function_call",
          name: "spawn_agent",
          call_id: "call-spawn-agent",
          arguments: JSON.stringify({
            task_name: "security_review",
            message: "检查鉴权边界",
          }),
        },
      }),
      JSON.stringify({
        timestamp: "2026-07-21T10:00:02.000Z",
        type: "response_item",
        payload: {
          type: "function_call_output",
          call_id: "call-spawn-agent",
          output: JSON.stringify({
            agent_id: "agent-security",
            nickname: "安全检查",
          }),
        },
      }),
      JSON.stringify({
        timestamp: "2026-07-21T10:00:03.000Z",
        type: "response_item",
        payload: {
          type: "function_call",
          name: "close_agent",
          call_id: "call-close-agent",
          arguments: JSON.stringify({ target: "agent-security" }),
        },
      }),
      JSON.stringify({
        timestamp: "2026-07-21T10:00:04.000Z",
        type: "response_item",
        payload: {
          type: "function_call_output",
          call_id: "call-close-agent",
          output: JSON.stringify({ previous_status: "completed" }),
        },
      }),
      "",
    ].join("\n"),
    "utf-8",
  );

  const service = new CodexSessionImportService(path.join(tempRoot, "sessions"));
  const replay = await service.loadReplayByThreadId(threadId);
  const updates = replay?.events.filter(
    (event) => event.type === "session-subagents-updated",
  ) ?? [];

  assert.equal(updates.length, 2);
  assert.deepEqual(updates[0]?.payload.agents.map((agent) => ({
    id: agent.id,
    name: agent.name,
    status: agent.status,
    summary: agent.summary,
  })), [
    {
      id: "agent-security",
      name: "安全检查",
      status: "running",
      summary: "检查鉴权边界",
    },
  ]);
  assert.equal(updates[1]?.payload.agents[0]?.status, "completed");
});

test("CodexSessionImportService 可从本地 Codex jsonl 生成轻量导入列表", async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-local-index-"));
  const sessionsRoot = path.join(tempRoot, "sessions", "2026", "06", "16");
  await fs.mkdir(sessionsRoot, { recursive: true });

  const threadId = "019ed079-9ab5-7930-a5b1-2687b7d460c1";
  await fs.writeFile(
    path.join(sessionsRoot, `rollout-2026-06-16T20-48-10-${threadId}.jsonl`),
    [
      JSON.stringify({
        timestamp: "2026-06-16T12:48:11.044Z",
        type: "session_meta",
        payload: {
          id: threadId,
          cwd: "/data/remote_vibecoding_app",
          source: "vscode",
          originator: "codex_cli_rs",
          model_provider: "openclaw",
        },
      }),
      JSON.stringify({
        timestamp: "2026-06-16T12:48:12.000Z",
        type: "event_msg",
        payload: { type: "user_message", message: "继续优化导入" },
      }),
      "",
    ].join("\n"),
    "utf-8",
  );

  const service = new CodexSessionImportService(path.join(tempRoot, "sessions"));
  const summaries = await service.listLocalArchiveThreads(new Set(), {
    limit: 50,
  });

  assert.equal(summaries.length, 1);
  assert.equal(summaries[0]?.id, threadId);
  assert.equal(summaries[0]?.provider, "codex");
  assert.equal(summaries[0]?.workspacePath, "/data/remote_vibecoding_app");
  assert.equal(summaries[0]?.preview, "继续优化导入");
  assert.equal(summaries[0]?.hasReplayableHistory, true);
});

test("CodexSessionImportService 不把子 Agent 归档放入普通导入列表", async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-subagent-index-"));
  const sessionsRoot = path.join(tempRoot, "sessions", "2026", "09", "01");
  await fs.mkdir(sessionsRoot, { recursive: true });

  const threadId = "01a0559a-4a49-7273-b251-86297c77387b";
  await fs.writeFile(
    path.join(sessionsRoot, `rollout-2026-09-01T10-00-00-${threadId}.jsonl`),
    [
      JSON.stringify({
        timestamp: "2026-09-01T10:00:00.000Z",
        type: "session_meta",
        payload: {
          id: threadId,
          cwd: "/data/project",
          source: {
            subagent: {
              thread_spawn: {
                parent_thread_id: "01a0535b-500b-77a1-917d-191f4baa70aa",
                agent_path: "/root/runtime_map",
              },
            },
          },
        },
      }),
      JSON.stringify({
        timestamp: "2026-09-01T10:00:01.000Z",
        type: "event_msg",
        payload: { type: "user_message", message: "检查运行时映射" },
      }),
      "",
    ].join("\n"),
    "utf-8",
  );

  const service = new CodexSessionImportService(path.join(tempRoot, "sessions"));
  const summaries = await service.listLocalArchiveThreads(new Set());
  const appServerSummaries = await service.listImportableThreads(
    [{ id: threadId }],
    new Set(),
  );

  assert.deepEqual(summaries, []);
  assert.deepEqual(appServerSummaries, []);
});

test("CodexSessionImportService 多个 session_meta 不覆盖首条用户消息标题", async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-multi-meta-index-"));
  const sessionsRoot = path.join(tempRoot, "sessions", "2026", "09", "01");
  await fs.mkdir(sessionsRoot, { recursive: true });

  const threadId = "01a052df-0df5-76a3-93ab-dd9e2ecf5c03";
  await fs.writeFile(
    path.join(sessionsRoot, `rollout-2026-09-01T11-00-00-${threadId}.jsonl`),
    [
      JSON.stringify({
        timestamp: "2026-09-01T11:00:00.000Z",
        type: "session_meta",
        payload: { id: threadId, cwd: "/data/aegis_clip" },
      }),
      JSON.stringify({
        timestamp: "2026-09-01T11:00:00.500Z",
        type: "session_meta",
        payload: {
          id: "01a05219-72b5-7983-9c18-7ec2222b7436",
          cwd: "/data/other-project",
        },
      }),
      JSON.stringify({
        timestamp: "2026-09-01T11:00:01.000Z",
        type: "event_msg",
        payload: {
          type: "user_message",
          message: "我现在想研发一个项目，目标是做 Dota 玩家切片视频生成",
        },
      }),
      "",
    ].join("\n"),
    "utf-8",
  );

  const service = new CodexSessionImportService(path.join(tempRoot, "sessions"));
  const summaries = await service.listLocalArchiveThreads(new Set());

  assert.equal(summaries.length, 1);
  assert.equal(
    summaries[0]?.title,
    "我现在想研发一个项目，目标是做 Dota 玩家切片视频生成",
  );
  assert.equal(summaries[0]?.preview, summaries[0]?.title);
  assert.equal(summaries[0]?.workspacePath, "/data/aegis_clip");
});

test("CodexSessionImportService UUID 标题回退为未命名会话", async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-uuid-title-"));
  const sessionsRoot = path.join(tempRoot, "sessions", "2026", "09", "01");
  await fs.mkdir(sessionsRoot, { recursive: true });

  const threadId = "01a05834-328f-7aa3-93ab-dd9e2ecf5c03";
  await fs.writeFile(
    path.join(sessionsRoot, `rollout-2026-09-01T12-00-00-${threadId}.jsonl`),
    `${JSON.stringify({
      timestamp: "2026-09-01T12:00:00.000Z",
      type: "session_meta",
      payload: {
        id: threadId,
        preview: "01a05834-328f-...",
        cwd: "/data/project",
      },
    })}\n`,
    "utf-8",
  );

  const service = new CodexSessionImportService(path.join(tempRoot, "sessions"));
  const localSummaries = await service.listLocalArchiveThreads(new Set());
  const appServerSummaries = await service.listImportableThreads(
    [
      {
        id: "01a05834-328f-7aa3-93ab-dd9e2ecf5c04",
        preview: "01a05834-328f-...",
        name: "01a05834-328f-7aa3-93ab-dd9e2ecf5c04",
      },
    ],
    new Set(),
  );

  assert.equal(localSummaries[0]?.title, "未命名会话");
  assert.equal(appServerSummaries[0]?.title, "未命名会话");
});

test("CodexSessionImportService 可从指定 offset 读取新增 jsonl", async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-increment-"));
  const sessionsRoot = path.join(tempRoot, "sessions", "2026", "06", "18");
  await fs.mkdir(sessionsRoot, { recursive: true });

  const threadId = "33333333-3333-4333-8333-333333333333";
  const filePath = path.join(sessionsRoot, `rollout-2026-06-18T10-00-00-${threadId}.jsonl`);
  const initialContent = [
    JSON.stringify({
      timestamp: "2026-06-18T10:00:00.000Z",
      type: "session_meta",
      payload: {
        id: threadId,
        cwd: "/data/project",
        model_provider: "openclaw",
      },
    }),
    JSON.stringify({
      timestamp: "2026-06-18T10:00:01.000Z",
      type: "event_msg",
      payload: { type: "user_message", message: "导入前问题" },
    }),
    "",
  ].join("\n");
  await fs.writeFile(filePath, initialContent, "utf-8");
  const offset = Buffer.byteLength(initialContent, "utf-8");
  await fs.appendFile(
    filePath,
    [
      JSON.stringify({
        timestamp: "2026-06-18T10:00:02.000Z",
        type: "event_msg",
        payload: { type: "agent_message", message: "导入后回答" },
      }),
      "",
    ].join("\n"),
    "utf-8",
  );

  const service = new CodexSessionImportService(path.join(tempRoot, "sessions"));
  const archivePath = await service.findArchivePathByThreadId(threadId);
  const increment = await service.loadReplayIncrementByThreadId(threadId, {
    archivePath,
    offset,
  });

  assert.equal(archivePath, filePath);
  assert.equal(increment?.events.length, 1);
  assert.equal(increment?.events[0]?.type, "session-output");
  assert.equal(increment?.partialLine, "");
  assert.ok((increment?.nextOffset ?? 0) > offset);
});

test("CodexSessionImportService 从本轮新增归档读取图片生成结果", async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-image-increment-"));
  const sessionsRoot = path.join(tempRoot, "sessions", "2026", "07", "16");
  await fs.mkdir(sessionsRoot, { recursive: true });

  const threadId = "55555555-5555-4555-8555-555555555555";
  const turnId = "turn-image-archive-1";
  const filePath = path.join(
    sessionsRoot,
    `rollout-2026-07-16T12-00-00-${threadId}.jsonl`,
  );
  const initialContent = `${JSON.stringify({
    timestamp: "2026-07-16T12:00:00.000Z",
    type: "session_meta",
    payload: { id: threadId, cwd: "/data/project" },
  })}\n`;
  await fs.writeFile(filePath, initialContent, "utf-8");

  const service = new CodexSessionImportService(path.join(tempRoot, "sessions"));
  const cursor = await service.captureArchiveCursorByThreadId(threadId);
  const png = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d,
  ]);
  await fs.appendFile(
    filePath,
    `${JSON.stringify({
      timestamp: "2026-07-16T12:00:01.000Z",
      type: "response_item",
      payload: {
        type: "image_generation_call",
        id: "image-archive-1",
        status: "generating",
        revised_prompt: "一只测试猫",
        result: png.toString("base64"),
        internal_chat_message_metadata_passthrough: { turn_id: turnId },
      },
    })}\n`,
    "utf-8",
  );

  const increment = await service.loadGeneratedImageIncrementByThreadId(
    threadId,
    cursor!,
  );

  assert.equal(cursor?.archivePath, filePath);
  assert.equal(cursor?.offset, Buffer.byteLength(initialContent));
  assert.equal(increment?.images.length, 1);
  assert.equal(increment?.images[0]?.imageId, "image-archive-1");
  assert.equal(increment?.images[0]?.turnId, turnId);
  assert.equal(increment?.images[0]?.revisedPrompt, "一只测试猫");
  assert.deepEqual(increment?.images[0]?.result.bytes, png);
  assert.equal(increment?.hasMore, false);
});

test("CodexSessionImportService 增量读取不按提示词过滤图片", async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-noop-image-"));
  const sessionsRoot = path.join(tempRoot, "sessions", "2026", "07", "16");
  await fs.mkdir(sessionsRoot, { recursive: true });

  const threadId = "56565656-5656-4565-8565-565656565656";
  const filePath = path.join(
    sessionsRoot,
    `rollout-2026-07-16T12-00-00-${threadId}.jsonl`,
  );
  const initialContent = `${JSON.stringify({
    timestamp: "2026-07-16T12:00:00.000Z",
    type: "session_meta",
    payload: { id: threadId, cwd: "/data/project" },
  })}\n`;
  await fs.writeFile(filePath, initialContent, "utf-8");

  const service = new CodexSessionImportService(path.join(tempRoot, "sessions"));
  const cursor = await service.captureArchiveCursorByThreadId(threadId);
  const png = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d,
  ]);
  const placeholderPrompts = [" noop ", "NO-OP", "no op"];
  await fs.appendFile(
    filePath,
    `${placeholderPrompts
      .map((revisedPrompt, index) => JSON.stringify({
        timestamp: `2026-07-16T12:00:0${index + 1}.000Z`,
        type: "response_item",
        payload: {
          type: "image_generation_call",
          id: `image-archive-noop-${index}`,
          status: "completed",
          revised_prompt: revisedPrompt,
          result: png.toString("base64"),
          internal_chat_message_metadata_passthrough: {
            turn_id: "turn-image-archive-noop",
          },
        },
      }))
      .join("\n")}\n`,
    "utf-8",
  );

  const increment = await service.loadGeneratedImageIncrementByThreadId(
    threadId,
    cursor!,
  );

  assert.equal(increment?.images.length, 3);
  assert.deepEqual(
    increment?.images.map((image) => image.revisedPrompt),
    placeholderPrompts.map((prompt) => prompt.trim()),
  );
});

test("CodexSessionImportService 增量读取会保留未完成半行", async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-partial-"));
  const sessionsRoot = path.join(tempRoot, "sessions", "2026", "06", "18");
  await fs.mkdir(sessionsRoot, { recursive: true });

  const threadId = "44444444-4444-4444-8444-444444444444";
  const filePath = path.join(sessionsRoot, `rollout-2026-06-18T10-00-00-${threadId}.jsonl`);
  const firstPart = JSON.stringify({
    timestamp: "2026-06-18T10:00:02.000Z",
    type: "event_msg",
    payload: { type: "agent_message", message: "半行回答" },
  });
  await fs.writeFile(filePath, firstPart.slice(0, -8), "utf-8");

  const service = new CodexSessionImportService(path.join(tempRoot, "sessions"));
  const first = await service.loadReplayIncrementByThreadId(threadId, {
    archivePath: filePath,
    offset: 0,
  });

  assert.equal(first?.events.length, 0);
  assert.ok((first?.partialLine.length ?? 0) > 0);

  await fs.appendFile(filePath, `${firstPart.slice(-8)}\n`, "utf-8");
  const second = await service.loadReplayIncrementByThreadId(threadId, {
    archivePath: filePath,
    offset: first?.nextOffset ?? 0,
    partialLine: first?.partialLine,
    state: first?.state,
  });

  assert.equal(second?.events.length, 1);
  assert.equal(second?.events[0]?.type, "session-output");
  assert.equal(second?.partialLine, "");
});

test("CodexSessionImportService 初始导入保留完整长历史", async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-long-import-"));
  const sessionsRoot = path.join(tempRoot, "sessions", "2026", "06", "16");
  await fs.mkdir(sessionsRoot, { recursive: true });

  const threadId = "019ed0e5-cb33-7d81-8955-6c160e7a9a18";
  const lines = [
    JSON.stringify({
      timestamp: "2026-06-16T00:00:00.000Z",
      type: "session_meta",
      payload: {
        id: threadId,
        cwd: "/data/project",
        model_provider: "openclaw",
      },
    }),
    JSON.stringify({
      timestamp: "2026-06-16T00:00:00.500Z",
      type: "turn_context",
      payload: { model: "gpt-5.5" },
    }),
  ];

  for (let round = 1; round <= 9; round += 1) {
    lines.push(
      JSON.stringify({
        timestamp: `2026-06-16T00:${String(round).padStart(2, "0")}:00.000Z`,
        type: "event_msg",
        payload: {
          type: "user_message",
          message: `第 ${round} 轮问题`,
        },
      }),
    );
    lines.push(
      JSON.stringify({
        timestamp: `2026-06-16T00:${String(round).padStart(2, "0")}:30.000Z`,
        type: "event_msg",
        payload: {
          type: "agent_message",
          message: `第 ${round} 轮回答`,
        },
      }),
    );
  }

  await fs.writeFile(
    path.join(sessionsRoot, `rollout-2026-06-16T00-00-00-${threadId}.jsonl`),
    `${lines.join("\n")}\n`,
    "utf-8",
  );

  const service = new CodexSessionImportService(path.join(tempRoot, "sessions"));
  const replay = await service.loadReplayByThreadId(threadId);

  assert.ok(replay);
  assert.equal(replay?.prompt, "第 1 轮问题");
  assert.equal(replay?.latestPrompt, "第 9 轮问题");
  assert.equal(replay?.modelLabel, "gpt-5.5");
  const userPrompts = replay?.events
    .filter((event) => event.type === "session-user-input")
    .map((event) => (event.payload as { prompt: string }).prompt);
  assert.deepEqual(userPrompts, [
    "第 1 轮问题",
    "第 2 轮问题",
    "第 3 轮问题",
    "第 4 轮问题",
    "第 5 轮问题",
    "第 6 轮问题",
    "第 7 轮问题",
    "第 8 轮问题",
    "第 9 轮问题",
  ]);
  assert.equal(replay?.events.at(-1)?.type, "session-finished");
});

test("CodexSessionImportService 按固定窗口分批导入并报告单调进度", async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-stream-import-"));
  const sessionsRoot = path.join(tempRoot, "sessions", "2026", "09", "01");
  await fs.mkdir(sessionsRoot, { recursive: true });

  const threadId = "01a05d7d-9a1b-7a80-98bc-825585c21dc5";
  const filePath = path.join(
    sessionsRoot,
    `rollout-2026-09-01T12-00-00-${threadId}.jsonl`,
  );
  const lines = [
    JSON.stringify({
      timestamp: "2026-09-01T12:00:00.000Z",
      type: "session_meta",
      payload: { id: threadId, cwd: "/data/project" },
    }),
    ...Array.from({ length: 12 }, (_, index) => JSON.stringify({
      timestamp: `2026-09-01T12:00:${String(index + 1).padStart(2, "0")}.000Z`,
      type: "event_msg",
      payload: {
        type: "item_completed",
        item: {
          type: "UserMessage",
          id: `user-${index + 1}`,
          content: [{ type: "text", text: `流式问题 ${index + 1}` }],
        },
      },
    })),
    "",
  ];
  const archiveContent = lines.join("\n");
  await fs.writeFile(filePath, archiveContent, "utf-8");

  const service = new CodexSessionImportService(path.join(tempRoot, "sessions"));
  const progress: Array<{
    bytesRead: number;
    totalBytes: number;
    persistedEventCount: number;
    stage: string;
  }> = [];
  const batches: number[] = [];
  const importedPrompts: string[] = [];
  const replay = await service.streamReplayByThreadId(threadId, {
    maxBytes: 128,
    onBatch: async (events) => {
      batches.push(events.length);
      importedPrompts.push(
        ...events.flatMap((event) => event.type === "session-user-input"
          ? [event.payload.prompt]
          : []),
      );
    },
    onProgress: async (current) => {
      progress.push({
        bytesRead: current.bytesRead,
        totalBytes: current.totalBytes,
        persistedEventCount: current.persistedEventCount,
        stage: current.stage,
      });
    },
  });

  assert.ok(replay);
  assert.deepEqual(replay?.events, []);
  assert.equal(replay?.archiveOffset, Buffer.byteLength(archiveContent));
  assert.equal(replay?.archivePartialLine, "");
  assert.deepEqual(importedPrompts, Array.from(
    { length: 12 },
    (_, index) => `流式问题 ${index + 1}`,
  ));
  assert.ok(batches.length > 1);
  assert.ok(progress.some((item) => item.stage === "reading"));
  assert.ok(progress.some((item) => item.stage === "persisting"));
  for (let index = 1; index < progress.length; index += 1) {
    assert.ok(progress[index]!.bytesRead >= progress[index - 1]!.bytesRead);
    assert.ok(
      progress[index]!.persistedEventCount
        >= progress[index - 1]!.persistedEventCount,
    );
  }
  assert.equal(progress.at(-1)?.bytesRead, progress.at(-1)?.totalBytes);
  assert.equal(progress.at(-1)?.persistedEventCount, 12);
});

test("CodexSessionImportService 大命令输出跨窗口完整导入且不重复保存负载", async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-large-output-"));
  const sessionsRoot = path.join(tempRoot, "sessions", "2026", "09", "01");
  await fs.mkdir(sessionsRoot, { recursive: true });

  const threadId = "01a05d7d-9a1b-7a80-98bc-825585c21dc6";
  const output = "完整命令输出\n".repeat(16_384);
  const archiveContent = [
    JSON.stringify({
      timestamp: "2026-09-01T12:00:00.000Z",
      type: "session_meta",
      payload: { id: threadId, cwd: "/data/project" },
    }),
    JSON.stringify({
      timestamp: "2026-09-01T12:00:01.000Z",
      type: "event_msg",
      payload: {
        type: "item_completed",
        item: {
          type: "CommandExecution",
          id: "large-command-1",
          command: "/bin/bash -lc big-output",
          aggregated_output: output,
          exit_code: 0,
        },
      },
    }),
    "",
  ].join("\n");
  await fs.writeFile(
    path.join(sessionsRoot, `rollout-2026-09-01T12-00-00-${threadId}.jsonl`),
    archiveContent,
    "utf-8",
  );

  const service = new CodexSessionImportService(path.join(tempRoot, "sessions"));
  const batches: ServerMessage[][] = [];
  await service.streamReplayByThreadId(threadId, {
    maxBytes: 64 * 1024,
    onBatch: async (events) => batches.push(events),
  });

  const commandEvent = batches
    .flat()
    .find((event) => event.type === "session-output");
  assert.ok(commandEvent?.type === "session-output");
  const item = commandEvent.payload.jsonPayload?.item as
    | Record<string, unknown>
    | undefined;
  assert.equal(item?.aggregatedOutput, output);
  assert.equal(commandEvent.payload.chunk, "");
  const outputBytes = Buffer.byteLength(output, "utf-8");
  assert.ok(
    Buffer.byteLength(JSON.stringify(commandEvent.payload), "utf-8")
      < outputBytes * 1.2,
  );
});

test("ClaudeSessionImportService 解析 Claude Code jsonl 并映射历史回放", async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "claude-import-"));
  const claudeHome = path.join(tempRoot, ".claude");
  const projectRoot = path.join(claudeHome, "projects", "-data-project");
  await fs.mkdir(projectRoot, { recursive: true });

  const sessionId = "22222222-2222-4222-8222-222222222222";
  await fs.writeFile(
    path.join(projectRoot, `${sessionId}.jsonl`),
    [
      JSON.stringify({
        type: "user",
        timestamp: "2026-05-21T00:00:01.000Z",
        message: {
          role: "user",
          content: [{ type: "text", text: "Claude 第一轮问题" }],
        },
        cwd: "/data/project",
        sessionId,
      }),
      JSON.stringify({
        type: "ai-title",
        timestamp: "2026-05-21T00:00:01.500Z",
        aiTitle: "Claude 导入测试",
        sessionId,
      }),
      JSON.stringify({
        type: "assistant",
        timestamp: "2026-05-21T00:00:02.000Z",
        message: {
          role: "assistant",
          model: "claude-sonnet-4-6",
          content: [{ type: "text", text: "Claude 第一轮回答" }],
        },
        cwd: "/data/project",
        sessionId,
      }),
      JSON.stringify({
        type: "assistant",
        timestamp: "2026-05-21T00:00:03.000Z",
        message: {
          role: "assistant",
          model: "claude-sonnet-4-6",
          content: [
            {
              type: "tool_use",
              id: "tool-1",
              name: "Bash",
              input: { command: "pwd" },
            },
          ],
        },
        cwd: "/data/project",
        sessionId,
      }),
      JSON.stringify({
        type: "user",
        timestamp: "2026-05-21T00:00:04.000Z",
        message: {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: "tool-1",
              content: "/data/project",
              is_error: false,
            },
          ],
        },
        cwd: "/data/project",
        sessionId,
      }),
      JSON.stringify({
        type: "user",
        timestamp: "2026-05-21T00:00:05.000Z",
        message: {
          role: "user",
          content: [{ type: "text", text: "Claude 第二轮问题" }],
        },
        cwd: "/data/project",
        sessionId,
      }),
      "",
    ].join("\n"),
    "utf-8",
  );

  const service = new ClaudeSessionImportService(claudeHome);
  const importableThreads = await service.listImportableThreads(new Set());
  assert.equal(importableThreads.length, 1);
  assert.equal(importableThreads[0]?.provider, "claude-code");
  assert.equal(importableThreads[0]?.title, "Claude 导入测试");

  const replay = await service.loadReplayBySessionId(sessionId);
  assert.ok(replay);
  assert.equal(replay?.prompt, "Claude 第一轮问题");
  assert.equal(replay?.workspacePath, "/data/project");
  assert.equal(replay?.modelLabel, "claude-sonnet-4-6");
  assert.equal(replay?.modelProvider, "Anthropic");
  assert.equal(replay?.events[0]?.type, "session-output");
  assert.equal(replay?.events[1]?.type, "session-output");
  assert.equal(replay?.events[2]?.type, "session-user-input");
  assert.equal(replay?.events.at(-1)?.type, "session-finished");
});


test("本地历史导入列表默认超过 200，显式数量仍可限制", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "codex-unlimited-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  for (let i = 0; i < 205; i++) {
    const id = `019ed079-9ab5-7930-a5b1-${String(i).padStart(12, "0")}`;
    await fs.writeFile(path.join(root, `rollout-2026-10-29T00-00-00-${id}.jsonl`), [
      JSON.stringify({ timestamp: "2026-10-29T00:00:00Z", type: "session_meta", payload: { id, cwd: "/tmp/project", source: "cli" } }),
      JSON.stringify({ timestamp: "2026-10-29T00:00:01Z", type: "event_msg", payload: { type: "user_message", message: `历史 ${i}` } }), "",
    ].join("\n"));
  }
  const service = new CodexSessionImportService(root);
  const start = performance.now();
  const all = await service.listLocalArchiveThreads(new Set());
  assert.equal(all.length, 205);
  assert.equal(new Set(all.map(x => x.id)).size, 205);
  assert.equal((await service.listLocalArchiveThreads(new Set(), { limit: 10 })).length, 10);
  assert.equal((await service.listLocalArchiveThreads(new Set([all[0]!.id]))).length, 204);
  console.info(`[unlimited-history] archives=205 elapsedMs=${(performance.now() - start).toFixed(1)}`);
});
