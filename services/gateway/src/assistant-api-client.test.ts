import test from "node:test";
import assert from "node:assert/strict";
import { streamAssistantResponse } from "./assistant-api-client.js";

const done = { type: "response.completed", response: { status: "completed", output: [] } };
function response(events: unknown[], fragmented = false): Response {
  const bytes = new TextEncoder().encode(events.map((e) => `data: ${JSON.stringify(e)}\r\n\r\n`).join(""));
  return new Response(new ReadableStream({ start(controller) {
    for (let i = 0; i < bytes.length; i += fragmented ? 3 : bytes.length) controller.enqueue(bytes.slice(i, i + (fragmented ? 3 : bytes.length)));
    controller.close();
  } }));
}
const input = { baseUrl: "https://provider.invalid/v1", apiKey: "test-secret", model: "grok-4.7",
  instructions: "test", messages: [{ role: "user", content: "你好" }], tools: [], signal: new AbortController().signal };

test("Responses: 稀疏输出索引保持对应，done正文不重复，重复call去重", async () => {
  let text = "";
  const tool = { type: "function_call", call_id: "one", name: "web_search", arguments: "{}" };
  const result = await streamAssistantResponse({ ...input, onText: (v) => text += v, fetch: async () => response([
    { type: "response.output_text.delta", output_index: 3, delta: "新" },
    { type: "response.output_text.done", output_index: 3, text: "新闻" },
    { type: "response.output_item.done", output_index: 3, item: { type: "message", content: [{ type: "output_text", text: "新闻" }] } },
    { type: "response.output_item.done", output_index: 5, item: tool },
    { type: "response.output_item.done", output_index: 6, item: tool }, done,
  ]) });
  assert.equal(text, "新闻"); assert.equal(result.calls.length, 1); assert.equal(result.output.length, 2);
});

test("Responses: 工具不完整、重复参数冲突与累计内容超限明确失败", async () => {
  const tool = { type: "function_call", call_id: "one", name: "web_search", arguments: "{}" };
  for (const output of [[{ ...tool, arguments: undefined }], [{ ...tool, status: "in_progress" }],
    [tool, { ...tool, arguments: '{"other":true}' }]]) {
    await assert.rejects(streamAssistantResponse({ ...input, onText: () => {}, fetch: async () => response([
      { type: "response.completed", response: { output } },
    ]) }), /不完整|不一致/);
  }
  await assert.rejects(streamAssistantResponse({ ...input, onText: () => {}, fetch: async () => response(
    Array.from({ length: 3 }, (_, i) => ({ type: "response.output_text.done", output_index: i, text: "x".repeat(800_000) })),
  ) }), /累计内容过大/);
});

test("Responses: 最终正文补齐缺失增量，多文本项目不会重复或遗漏", async () => {
  let text = "";
  await streamAssistantResponse({ ...input, onText: (v) => text += v, fetch: async () => response([
    { type: "response.output_text.delta", output_index: 0, content_index: 0, delta: "已" },
    { type: "response.output_text.done", output_index: 0, content_index: 0, text: "已找到" },
    { type: "response.completed", response: { status: "completed", output: [
      { type: "message", role: "assistant", content: [{ type: "output_text", text: "已找到" }] },
      { type: "message", role: "assistant", content: [{ type: "output_text", text: "三条资料" }] },
    ] } },
  ], true) });
  assert.equal(text, "已找到三条资料");
});

test("Responses: 只有完成对象的正文也可读取，done工具只在整轮完成后执行", async () => {
  let text = "";
  const tool = { id: "fc-1", type: "function_call", name: "web_search", call_id: "call-1", arguments: '{"query":"news"}' };
  const events = [{ type: "response.output_item.done", output_index: 0, item: tool },
    { type: "response.output_text.done", output_index: 1, content_index: 0, text: "检索中" }, done];
  const result = await streamAssistantResponse({ ...input, onText: (v) => text += v, fetch: async () => response(events) });
  assert.equal(text, "检索中");
  assert.equal(result.calls[0]?.id, "call-1");
  await assert.rejects(streamAssistantResponse({ ...input, onText: () => {}, fetch: async () => response(events.slice(0, -1)) }), /未完成/);
  text = "";
  await streamAssistantResponse({ ...input, onText: (v) => text += v, fetch: async () => response([
    { type: "response.completed", response: { output: [{ type: "message", content: [{ type: "output_text", text: "最终正文" }] }] } },
  ]) });
  assert.equal(text, "最终正文");
});

test("Responses: UTF-8 和 CRLF 分片仍能完成，普通对话没有编程工具", async () => {
  let text = "";
  await streamAssistantResponse({ ...input, onText: (v) => text += v,
    fetch: async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      assert.equal(body.model, "grok-4.7"); assert.equal(body.store, false);
      assert.equal(body.tools, undefined); assert.equal(body.reasoning, undefined);
      return response([{ type: "response.output_text.delta", delta: "你好世界" }, done], true);
    } });
  assert.equal(text, "你好世界");
});

test("Responses: HTTP 200 断流、流内失败和 incomplete 均不能报告成功", async () => {
  for (const events of [[], [{ type: "response.output_text.delta", delta: "半句" }],
    [{ type: "error", error: { message: "参数错误" } }], [{ type: "response.incomplete" }]]) {
    await assert.rejects(streamAssistantResponse({ ...input, onText: () => {}, fetch: async () => response(events) }));
  }
});

test("Responses: 工具调用只从完整响应读取，保留 parameters", async () => {
  const result = await streamAssistantResponse({ ...input, onText: () => {}, tools: [{
    name: "search", description: "query", parameters: { type: "object", properties: { query: { type: "string" } } }, call: async () => "result",
  }], fetch: async (_url, init) => {
    const tools = JSON.parse(String(init?.body)).tools;
    assert.equal(tools[0].type, "function"); assert.ok(tools[0].parameters.properties.query);
    return response([{ type: "response.completed", response: { output: [
      { type: "function_call", call_id: "call-1", name: "search", arguments: '{"query":"test"}' },
    ] } }]);
  } });
  assert.deepEqual(result.calls, [{ id: "call-1", name: "search", arguments: '{"query":"test"}' }]);
});

test("Responses: 错误正文中的 API Key 被隐藏", async () => {
  await assert.rejects(streamAssistantResponse({ ...input, onText: () => {},
    fetch: async () => new Response("invalid test-secret", { status: 422 }),
  }), (error: Error) => !error.message.includes("test-secret") && error.message.includes("422"));
});

test("Responses: 停止信号会中止上游请求", async () => {
  const controller = new AbortController();
  const request = streamAssistantResponse({ ...input, signal: controller.signal, onText: () => {},
    fetch: async (_url, init) => new Promise((_resolve, reject) => {
      init!.signal!.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    }),
  });
  controller.abort(); await assert.rejects(request, /aborted/);
});

test("Responses: 超大 SSE 帧及时拒绝", async () => {
  await assert.rejects(streamAssistantResponse({ ...input, onText: () => {},
    fetch: async () => new Response(`data: ${"x".repeat(2 * 1024 * 1024 + 1)}`),
  }), /事件过大/);
});
