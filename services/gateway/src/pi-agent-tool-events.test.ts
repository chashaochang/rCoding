import test from "node:test";
import assert from "node:assert/strict";
import { PiAgentToolEvents } from "./pi-agent-tool-events.js";

test("工具快照累计替换、100ms 节流及完成强刷，真实退出码保留", () => {
  const outputs: any[] = []; let now = 0;
  const tools = new PiAgentToolEvents("turn", e => outputs.push(e), () => now);
  tools.handle({ type: "tool_execution_start", toolCallId: "c", toolName: "bash", args: { command: "exit 7" } });
  for (let i = 0; i < 1000; i++) {
    now = i;
    tools.handle({ type: "tool_execution_update", toolCallId: "c", partialResult: { content: [{ type: "text", text: String(i) }] } });
  }
  assert.equal(outputs.length, 11);
  tools.handle({ type: "tool_execution_end", toolCallId: "c", result: {
    content: [{ type: "text", text: "失败" }], structuredContent: { exit_code: 7 }, isError: true,
  } });
  const last = outputs.at(-1).jsonPayload;
  assert.equal(last.command, "exit 7"); assert.equal(last.exitCode, 7);
  assert.equal(last.status, "failed"); assert.equal(last.output, "失败");
});

test("工具中断保留已展示输出并结束卡片", () => {
  const outputs: any[] = [];
  const tools = new PiAgentToolEvents("turn", e => outputs.push(e));
  tools.handle({ type: "tool_execution_start", toolCallId: "c", toolName: "bash" });
  tools.handle({ type: "tool_execution_update", toolCallId: "c", partialResult: { content: [{ type: "text", text: "已有输出" }] } });
  tools.close(true); tools.close(true);
  assert.equal(outputs.length, 3);
  assert.equal(outputs.at(-1).jsonPayload.status, "cancelled");
  assert.equal(outputs.at(-1).jsonPayload.output, "已有输出");
});

test("工具拒绝不伪造退出码，edit 只使用成功结果补丁", () => {
  const outputs: any[] = [];
  const tools = new PiAgentToolEvents("turn", e => outputs.push(e));
  tools.handle({ type: "tool_execution_end", toolCallId: "deny", toolName: "bash", isError: true });
  assert.equal(outputs.at(-1).jsonPayload.exitCode, undefined);
  assert.equal(outputs.at(-1).jsonPayload.status, "failed");
  tools.handle({ type: "tool_execution_start", toolCallId: "edit", toolName: "edit", args: { path: "file.txt" } });
  tools.handle({ type: "tool_execution_end", toolCallId: "edit", result: { details: { patch: "x".repeat(100_000) } } });
  assert.equal(outputs.at(-1).jsonPayload.diff.length, 32_768);
  assert.equal(outputs.at(-1).jsonPayload.path, "file.txt");
  assert.equal(outputs.at(-1).jsonPayload.fileChanged, true);
});
