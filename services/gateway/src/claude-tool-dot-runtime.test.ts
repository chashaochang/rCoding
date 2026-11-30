import assert from "node:assert/strict";
import test from "node:test";
import { ClaudeCodeRuntimeClient, type ClaudeRuntimeEvent } from "./claude-code-runtime-client.js";
import { loadGatewayConfig } from "./config.js";

const assistant = (id: string, content: unknown[]) => ({ type: "assistant", session_id: "provider", message: { id, content } });
const text = (value: string) => ({ type: "text", text: value });
const tool = { type: "tool_use", id: "call-1", name: "Bash", input: { command: "pwd" } };
const stream = (event: Record<string, unknown>) => ({ type: "stream_event", session_id: "provider", event });
const result = (value: string) => ({ type: "result", subtype: "success", session_id: "provider", result: value, is_error: false });
function streamedText(id: string, chunks: string[]) {
  return [
    stream({ type: "message_start", message: { id, content: [] } }),
    stream({ type: "content_block_start", index: 0, content_block: text("") }),
    ...chunks.map((value) => stream({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: value } })),
    stream({ type: "content_block_stop", index: 0 }),
  ];
}
async function run(records: Record<string, unknown>[], fail = false) {
  const events: ClaudeRuntimeEvent[] = [];
  async function* messages() {
    yield { type: "system", subtype: "init", session_id: "provider" };
    for (const record of records) yield record;
    if (fail) throw new Error("模拟流中断");
  }
  const client = new ClaudeCodeRuntimeClient(loadGatewayConfig({ GATEWAY_ENABLE_CLAUDE_CODE: "true" }), (() =>
    Object.assign(messages(), { interrupt: async () => {}, close: () => {} }) as never) as never);
  let complete!: () => void;
  const done = new Promise<void>((resolve) => { complete = resolve; });
  client.onEvent((event) => { events.push(event); if (event.type === "finished") complete(); });
  await client.startTurn({ sessionId: "gateway", workspacePath: "/tmp", prompt: "测试展示" });
  await done;
  return events;
}
function displayedTexts(events: ClaudeRuntimeEvent[]) {
  return events.flatMap((event) => {
    if (event.type === "output") {
      const payload = event.jsonPayload as { delta?: string; item?: { type?: string; text?: string } } | undefined;
      if (event.eventType === "item/agentMessage/delta") return [payload?.delta ?? ""];
      if (event.eventType === "item/completed" && payload?.item?.type === "agentMessage") return [payload.item.text ?? ""];
    }
    if (event.type === "agent-runtime" && event.event.type === "timeline") {
      const mutation = event.event.mutation;
      if (mutation.operation === "append" && mutation.field === "text") return [mutation.delta];
      const patch = mutation.operation === "create" ? mutation.item
        : mutation.operation === "patch" || mutation.operation === "complete" ? mutation.patch : undefined;
      if (patch?.kind === "assistant-message" && "text" in patch) return [String(patch.text ?? "")];
    }
    return [];
  });
}

for (const streaming of [false, true]) {
  test(`工具句点在两套展示通道均不出现且工具和终态保留 streaming=${streaming}`, async () => {
    const records = streaming ? [
      ...streamedText("m1", ["."]),
      stream({ type: "content_block_start", index: 1, content_block: tool }),
      stream({ type: "content_block_stop", index: 1 }),
      stream({ type: "message_stop" }),
    ] : [];
    records.push(assistant("m1", [text(".")]), assistant("m1", [tool]), result("."));
    const events = await run(records);
    assert.equal(displayedTexts(events).some((value) => value.trim() === "."), false);
    assert.match(JSON.stringify(events.filter((event) => event.type === "agent-runtime")), /call-1/);
    assert.equal(events.filter((event) => event.type === "finished").length, 1);
    assert.equal(events.at(-1)?.type, "finished");
  });
}

test("流式首增量是句点但完整块不是句点时保持正文", async () => {
  const events = await run([
    ...streamedText("sentence", [".", "env 文件已检查。"]),
    stream({ type: "message_stop" }),
    assistant("sentence", [text(".env 文件已检查。"), tool]), result(".env 文件已检查。"),
  ]);
  assert.ok(displayedTexts(events).includes(".env 文件已检查。"));
});

test("没有工具的纯句点回答及其他消息中的句点不误删", async () => {
  const events = await run([
    assistant("tools", [tool]), assistant("answer", [text(".")]), result("."),
  ]);
  assert.ok(displayedTexts(events).includes("."));
});

test("无后续边界的句点在异常退出时输出且父轮仍失败", async () => {
  const events = await run([assistant("incomplete", [text(".")])], true);
  assert.ok(displayedTexts(events).includes("."));
  const finished = events.find((event) => event.type === "finished");
  assert.equal(finished?.status, "failed");
  assert.match(JSON.stringify(events), /模拟流中断/);
});

test("子agent工具不能成为父回复句点的过滤证据", async () => {
  const events = await run([
    assistant("m1", [text(".")]),
    { ...assistant("m1", [tool]), parent_tool_use_id: "child-owner" },
    result("."),
  ]);
  assert.ok(displayedTexts(events).includes("."));
});
