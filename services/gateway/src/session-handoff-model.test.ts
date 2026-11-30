import assert from "node:assert/strict";
import test from "node:test";
import type { RemoteSession } from "./session.js";
import type { StoredProviderConfig } from "./provider-config.js";
import { createHandoffSummarizer } from "./session-handoff-model.js";

const config = (type: string) => ({ id: "original", type, defaultModel: "source-model", models: [],
  command: "claude", enabled: true, baseUrl: "https://source.invalid/v1", apiKey: "mock-key" } as StoredProviderConfig);
const source = { id: "local", providerSessionId: "native", modelOverride: "chosen-model", lastCompletedTurnId: "last" } as RemoteSession;
const history = { turnId: "old", cutoffAt: "fixed", text: "[old]\n用户：保持接口。\n助手：已测重连。" };
test("官方 Codex 只采样至指定轮次：编号以外的文字和不存在的记录不能进入摘要", async () => {
  const calls: string[] = [];
  const summarize = createHandoffSummarizer({ request: async (method: string, params: Record<string, unknown>) => {
    calls.push(method); assert.equal(params.providerConfigId, "original");
    if (method === "thread/fork") {
      assert.equal(params.threadId, "native"); assert.equal(params.lastTurnId, "old");
      assert.equal(params.ephemeral, true); assert.equal(params.deferGoalContinuation, true);
      return { thread: { id: "temporary" } };
    }
    assert.equal(params.threadId, "temporary");
    if (method === "thread/sample") {
      assert.equal(params.expectedTurnId, "old"); assert.equal(params.disableMcp, true);
      return { sourceTurnId: "old", text: JSON.stringify({ goal: [0], progress: [1, 15000, "不可转交的文字"] }) };
    }
    return {};
  } } as never);
  const result = await summarize(source, config("codex"), history);
  assert.match(result, /已测重连/); assert.doesNotMatch(result, /不可转交/);
  assert.deepEqual(calls, ["thread/fork", "thread/sample", "thread/unsubscribe"]);
});

test("兼容 Provider 使用绑定端点及模型，只有公开记录、无工具、禁止持久化", async () => {
  const summarize = createHandoffSummarizer({} as never, { fetch: async (url, init) => {
    assert.equal(url, "https://source.invalid/v1/responses");
    const body = JSON.parse(String(init!.body));
    assert.deepEqual(body.input, [{ role: "user", content: history.text }]);
    assert.equal(body.model, "chosen-model"); assert.equal(body.store, false); assert.equal(body.tools, undefined);
    return new Response(`data: ${JSON.stringify({ type: "response.completed", response: { status: "completed",
      output: [{ type: "message", content: [{ type: "output_text", text: "整理结果" }] }] } })}\n\n`);
  } });
  assert.equal(await summarize(source, config("openai-compatible"), history), "整理结果");
});

test("Claude 整理使用独立无工具单轮，不恢复旧会话、运行 hook 或加载项目配置", async () => {
  let closed = false;
  const summarize = createHandoffSummarizer({} as never, { query: (({ prompt, options }: any) => {
    assert.equal(prompt, history.text); assert.equal(options.model, "chosen-model");
    assert.equal(options.resume, undefined); assert.equal(options.persistSession, false); assert.equal(options.maxTurns, 1);
    assert.deepEqual(options.tools, []); assert.deepEqual(options.mcpServers, {}); assert.deepEqual(options.settingSources, []);
    assert.equal(options.settings.disableAllHooks, true); assert.equal(options.env.ANTHROPIC_BASE_URL, "https://source.invalid");
    return { close() { closed = true; }, async *[Symbol.asyncIterator]() { yield { type: "result", subtype: "success", result: "已整理" }; } };
  }) as never });
  assert.equal(await summarize(source, config("claude-code"), history), "已整理"); assert.equal(closed, true);
});
