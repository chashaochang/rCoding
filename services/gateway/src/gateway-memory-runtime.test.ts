import test from "node:test";
import assert from "node:assert/strict";
import { deliverGatewayMemory, gatewayMemoryReference, memoryTurnContext, prepareGatewayMemory } from "./gateway-memory-runtime.js";
import type { GatewayMemoryRuntime, MemoryTurnContext, PreparedMemory } from "./gateway-memory-types.js";
import type { RemoteSession } from "./session.js";
import { buildCodexInput } from "./codex-app-server-client.js";

const session = { id: "memory-test", providerConfigId: "provider", workspacePath: "/project" } as RemoteSession;
const prepared: PreparedMemory = { available: true, referenceText: "构建目录 /build/new", entries: [{ id: "host", version: 2 }], estimatedTokens: 20,
  projectId: "project", policyRevision: 1 };

test("原文与参考使用独立 Codex 文本块，空白和来源身份保持不变", () => {
  const prompt = "  路径改成新目录\n    保持缩进  ";
  const context = memoryTurnContext(session, prompt, "codex", "message-1");
  assert.equal(context.prompt, prompt);
  assert.equal(context.sourceId, "memory-test:message-1");
  const input = buildCodexInput(prompt, [], undefined, gatewayMemoryReference(prepared));
  assert.equal(input.length, 2);
  assert.match((input[0] as { text: string }).text, /不是用户本轮输入/);
  assert.equal((input[1] as { text: string }).text, prompt);
  assert.equal(memoryTurnContext({ ...session, scheduleId: "scheduled" }, prompt, "assistant-api").learningDisabled, true);
});

test("关闭会话记忆不调用统一读取或学习，普通记忆故障不阻断对话", async () => {
  let calls = 0;
  const runtime = { prepare: async () => { calls++; throw new Error("database unavailable"); },
    delivered: async () => { calls++; } } as unknown as GatewayMemoryRuntime;
  const disabled = memoryTurnContext({ ...session, memoryMode: "disabled" }, "请求", "codex");
  assert.equal(await prepareGatewayMemory(runtime, disabled), undefined);
  await deliverGatewayMemory(runtime, disabled, prepared);
  assert.equal(calls, 0);
  assert.equal(await prepareGatewayMemory(runtime, { ...disabled, memoryDisabled: false }), undefined);
});

test("达到关键背景更新边界时停止发送，不静默继续使用旧事实", async () => {
  const runtime = { prepare: async () => ({ ...prepared, needsNewSession: true }) } as GatewayMemoryRuntime;
  await assert.rejects(prepareGatewayMemory(runtime, memoryTurnContext(session, "继续", "codex")), /开启新会话/);
});

test("送达接口保持真实轮次及原文，不把参考重新作为学习来源", async () => {
  const received: MemoryTurnContext[] = [];
  const runtime = { delivered: async (context: MemoryTurnContext) => { received.push(context); } } as GatewayMemoryRuntime;
  const context = { ...memoryTurnContext(session, "用户的新纠正", "codex", "source"), turnId: "turn" };
  await deliverGatewayMemory(runtime, context, prepared);
  assert.deepEqual(received, [context]);
  assert.doesNotMatch(received[0]!.prompt, /构建目录/);
});
