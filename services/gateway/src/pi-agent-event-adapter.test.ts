import test from "node:test";
import assert from "node:assert/strict";
import { PiAgentEventAdapter, type PiAgentOutput } from "./pi-agent-event-adapter.js";
import { PiAgentPermissions } from "./pi-agent-permissions.js";

test("Pi 真实嵌套事件、文本去重、思考与终态错误", () => {
  const outputs: PiAgentOutput[] = [];
  const adapter = new PiAgentEventAdapter("turn", e => outputs.push(e));
  adapter.handle({ type: "message_start", message: { role: "assistant" } });
  adapter.handle({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "你好" } });
  adapter.handle({ type: "message_update", assistantMessageEvent: { type: "thinking_delta", delta: "思考" } });
  adapter.handle({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text: "你好" }], stopReason: "error" } });
  assert.equal(outputs.filter(x => x.eventType === "item/agentMessage/delta").map(x => x.chunk).join(""), "你好");
  assert.equal(outputs[1]?.eventType, "item/reasoning/textDelta");
  assert.equal(adapter.failed, true);
  adapter.handle({ type: "message_end", message: { role: "assistant", content: [], stopReason: "stop" } });
  assert.equal(adapter.failed, false);
});

test("Pi 工具输出有界且累计快照不会当 delta 重复追加", () => {
  const outputs: PiAgentOutput[] = [];
  const adapter = new PiAgentEventAdapter("turn", e => outputs.push(e));
  adapter.handle({ type: "tool_execution_start", toolName: "bash", toolCallId: "call", args: { command: "echo hello" } });
  adapter.handle({ type: "tool_execution_update", toolCallId: "call", partialResult: { content: [{ type: "text", text: "hello" }] } });
  adapter.handle({ type: "tool_execution_end", toolName: "bash", toolCallId: "call", result: { content: [{ type: "text", text: "x".repeat(100_000) }, { type: "image", data: "secret" }] } });
  assert.equal(outputs.length, 3);
  assert.equal(outputs[1]?.jsonPayload?.output, "hello");
  assert.equal(outputs[2]?.jsonPayload?.itemId, "call");
  assert.ok(JSON.stringify(outputs).length < 70_000);
  assert.ok(!JSON.stringify(outputs).includes("secret"));
});

test("Pi 最新压缩契约及重试终态可回放", () => {
  const outputs: PiAgentOutput[] = [];
  const adapter = new PiAgentEventAdapter("turn", e => outputs.push(e));
  adapter.handle({ type: "compaction_start", reason: "threshold" });
  adapter.handle({ type: "compaction_end", reason: "threshold", result: { summary: "摘要" } });
  assert.equal((outputs[0]?.jsonPayload?.item as any).id, (outputs[1]?.jsonPayload?.item as any).id);
  assert.equal((outputs[1]?.jsonPayload?.item as any).status, "completed");
  adapter.handle({ type: "compaction_end", aborted: true });
  assert.equal((outputs[2]?.jsonPayload?.item as any).status, "cancelled");
  adapter.handle({ type: "auto_retry_start", attempt: 1 });
  adapter.handle({ type: "auto_retry_end", success: false });
  assert.equal(outputs.at(-1)?.jsonPayload?.status, "failed");
});

test("Pi 审批批准、拒绝、超时及取消均释放等待", async () => {
  const permissions = new PiAgentPermissions(10);
  const controller = new AbortController();
  const yes = permissions.request(controller.signal, id => assert.equal(permissions.resolve(id, true), true));
  assert.equal(await yes, true);
  assert.equal(await permissions.request(controller.signal, id => permissions.resolve(id, false)), false);
  assert.equal(await permissions.request(controller.signal, () => {}), false);
  let cancelledId = "";
  const cancelled = permissions.request(controller.signal, id => { cancelledId = id; });
  controller.abort();
  assert.equal(await cancelled, false);
  assert.equal(permissions.resolve(cancelledId, true), false);
});

test("Pi message_end 携带 usage 时上报 thread/tokenUsage/updated", () => {
  const outputs: PiAgentOutput[] = [];
  const adapter = new PiAgentEventAdapter("turn-pi-1", e => outputs.push(e));
  adapter.handle({
    type: "message_end",
    message: {
      role: "assistant",
      content: [{ type: "text", text: "完成" }],
      stopReason: "stop",
      usage: { input: 120, output: 45, cacheRead: 30, totalTokens: 195 },
    },
  });
  const usageEvent = outputs.find((e) => e.eventType === "thread/tokenUsage/updated");
  assert.ok(usageEvent, "应发出 thread/tokenUsage/updated");
  const tokenUsage = usageEvent.jsonPayload?.tokenUsage as Record<string, any>;
  assert.equal(usageEvent.jsonPayload?.turnId, "turn-pi-1");
  assert.equal(tokenUsage?.mode, "delta");
  assert.equal(tokenUsage?.turnUsage?.outputTokens, 45);
  assert.equal(tokenUsage?.turnUsage?.inputTokens, 150);
  assert.equal(tokenUsage?.turnUsage?.cachedInputTokens, 30);
  assert.equal(tokenUsage?.turnUsage?.totalTokens, 195);
});
