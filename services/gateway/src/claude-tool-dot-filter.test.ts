import test from "node:test";
import assert from "node:assert/strict";
import { ClaudeToolDotFilter } from "./claude-tool-dot-filter.js";
import { ClaudeSdkTimelineAdapter } from "./claude-sdk-timeline-adapter.js";
import { buildStableRuntimeId } from "./agent-runtime-event.js";

type Raw = Record<string, unknown>;
let serial = 0;
const text = (value: string): Raw => ({ type: "text", text: value });
const tool = (type = "tool_use"): Raw => ({ type, id: "tool-1", name: "Read", input: { file_path: "example.ts" } });
const assistant = (id: string, content: Raw[], extra: Raw = {}): Raw => ({
  type: "assistant", uuid: `snapshot-${serial++}`, session_id: "session", parent_tool_use_id: null,
  message: { id, content, stop_reason: null }, ...extra,
});
const stream = (event: Raw, extra: Raw = {}): Raw => ({
  type: "stream_event", uuid: `stream-${serial++}`, session_id: "session", parent_tool_use_id: null, event, ...extra,
});
const start = (id = "model-1", extra: Raw = {}) => stream({ type: "message_start", message: { id } }, extra);
const blockStart = (index = 0, block = text("")) => stream({ type: "content_block_start", index, content_block: block });
const delta = (value: string, index = 0) => stream({ type: "content_block_delta", index, delta: { type: "text_delta", text: value } });
const stop = (index = 0) => stream({ type: "content_block_stop", index });
const messageStop = () => stream({ type: "message_stop" });
const result = (value = ".", extra: Raw = {}): Raw => ({
  type: "result", subtype: "success", session_id: "session", result: value, usage: { output_tokens: 7 }, ...extra,
});
function run(input: Raw[], filter = new ClaudeToolDotFilter()): Raw[] {
  return [...input.flatMap((raw) => filter.push(raw)), ...filter.flush()];
}
function content(raw: Raw): Raw[] {
  return (raw.message as { content: Raw[] }).content;
}
function event(raw: Raw): Raw {
  return raw.event as Raw;
}
function visible(raws: Raw[]): string[] {
  return raws.flatMap((raw) => {
    if (raw.type === "assistant") return content(raw).flatMap((block) => typeof block.text === "string" ? [block.text] : []);
    if (raw.type === "result") return typeof raw.result === "string" && raw.result ? [raw.result] : [];
    if (raw.type === "stream_event") {
      const value = event(raw);
      const block = value.content_block as Raw | undefined;
      const change = value.delta as Raw | undefined;
      return [block?.text, change?.text].filter((value): value is string => typeof value === "string" && value.length > 0);
    }
    return [];
  });
}

test("完整 assistant 仅过滤精确点块，保留索引、工具、元数据和原始输入", () => {
  const raw = assistant("model-1", [text(" \n.\t"), tool(), text("正常句子。"), text("..."), { type: "thinking", thinking: "." }]);
  const before = structuredClone(raw);
  const output = run([raw]);
  assert.deepEqual(visible(output), ["正常句子。", "..."]);
  assert.equal(content(output[0]!).length, 5);
  assert.deepEqual(content(output[0]!)[0], { type: "rcoding_suppressed_text" });
  assert.equal(content(output[0]!)[1], content(raw)[1]);
  assert.equal(output[0]!.uuid, raw.uuid);
  assert.deepEqual(raw, before);
});

for (const toolType of ["tool_use", "server_tool_use"]) {
  test(`流式点块整体移除，不生成空卡，保留 ${toolType} 索引和输入`, () => {
    const input = [start(), blockStart(), delta("."), stop(), blockStart(1, tool(toolType)),
      stream({ type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: '{"file_path":"example.ts"}' } }),
      stop(1), messageStop(), assistant("model-1", [text("."), tool(toolType)]), result()];
    const before = structuredClone(input);
    const output = run(input);
    assert.deepEqual(visible(output), []);
    assert.deepEqual(output.filter((raw) => raw.type === "stream_event"), [input[0], ...input.slice(4, 8)]);
    assert.equal(output.at(-1)!.result, "");
    assert.equal(output.at(-1)!.usage, input.at(-1)!.usage);
    assert.deepEqual(input, before);
  });
}

test("首 delta 是点但后续有文字：后续 delta 到达立即完整放行", () => {
  const filter = new ClaudeToolDotFilter();
  const opening = start();
  const initial = blockStart();
  const dot = delta(".");
  const rest = delta("这是合法句子");
  assert.deepEqual(filter.push(opening), [opening]);
  assert.deepEqual(filter.push(initial), []);
  assert.deepEqual(filter.push(dot), []);
  assert.deepEqual(filter.push(rest), [initial, dot, rest]);
  const closing = stop();
  assert.deepEqual(filter.push(closing), [closing]);
  const call = blockStart(1, tool());
  assert.deepEqual(filter.push(call), [call]);
  assert.deepEqual(filter.flush(), []);
});

test("工具已先到也必须等完整 block_stop，不能按 delta 丢点", () => {
  const input = [start(), blockStart(0, tool()), stop(0), blockStart(1), delta(".", 1), delta("后续", 1), stop(1)];
  assert.deepEqual(run(input), input);
});

test("纯文本点无工具在 result 边界无损放行，result 点也保留", () => {
  const input = [start(), blockStart(), delta("."), stop(), messageStop(), assistant("model-1", [text(".")]), result()];
  assert.deepEqual(run(input), input);
});

test("同 id 拆分 assistant 文本先到、工具后到，无流也可过滤", () => {
  const filter = new ClaudeToolDotFilter();
  const dot = assistant("model-1", [text(".")]);
  const call = assistant("model-1", [tool()]);
  assert.deepEqual(filter.push(dot), []);
  const output = filter.push(call);
  assert.deepEqual(visible(output), []);
  assert.equal(output.length, 2);
  assert.equal(output[1], call);
  assert.equal(filter.push(result())[0]!.result, "");
});

test("message_stop 早于分块快照，不能提前把点泄露到展示", () => {
  const filter = new ClaudeToolDotFilter();
  filter.push(start());
  for (const raw of [blockStart(), delta("."), stop(), messageStop(), assistant("model-1", [text(".")])]) {
    assert.deepEqual(filter.push(raw), []);
  }
  const output = filter.push(assistant("model-1", [tool()]));
  assert.deepEqual(visible(output), []);
  assert.ok(output.some((raw) => raw.type === "stream_event" && event(raw).type === "message_stop"));
  assert.deepEqual(filter.flush(), []);
});

test("完整块初始 text 也参与判断，空白分片不会改变 trim 语义", () => {
  const input = [start(), blockStart(0, text(" \t.")), delta("\n "), stop(), blockStart(1, tool()), stop(1)];
  assert.deepEqual(visible(run(input)), []);
  const normal = [start(), blockStart(0, text(" .")), delta("."), stop(), blockStart(1, tool())];
  assert.deepEqual(run(normal), normal);
});

test("不同模型 id 不能用后一条工具来过滤前一条纯文本点", () => {
  const dot = assistant("model-1", [text(".")]);
  const call = assistant("model-2", [tool()]);
  const final = result();
  assert.deepEqual(run([dot, call, final]), [dot, call, final]);
});

test("不同消息流切换保持顺序和索引", () => {
  const first = [start("first"), blockStart(), delta("."), stop(), messageStop()];
  const second = [start("second"), blockStart(0, tool()), stop(0), messageStop()];
  assert.deepEqual(run([...first, ...second]), [...first, ...second]);
});

test("子任务与根消息相同 id 仍不可交叉确认，结果不借用子任务证据", () => {
  const root = assistant("shared", [text(".")]);
  const child = assistant("shared", [text("."), tool()], { parent_tool_use_id: "parent-tool" });
  const final = result();
  const output = run([root, child, final]);
  assert.equal(output[0], root);
  assert.deepEqual(visible(output), [".", "."]);
  assert.equal(output.at(-1), final);
});

test("不同 session 相同 message id 也隔离", () => {
  const dot = assistant("shared", [text(".")]);
  const call = assistant("shared", [tool()], { session_id: "another-session" });
  const output = run([dot, call]);
  assert.deepEqual(output, [dot, call]);
});

test("重复 assistant 快照和 result fallback 不会重新显示已确认工具点", () => {
  const dot = assistant("model-1", [text(".")]);
  const output = run([assistant("model-1", [text("."), tool()]), dot, dot, result()]);
  assert.deepEqual(visible(output), []);
  assert.equal(output.length, 4);
});

test("后续新的纯文本点覆盖旧工具点证据，result 点保留", () => {
  const final = result();
  const output = run([assistant("old", [text("."), tool()]), assistant("new", [text(".")]), final]);
  assert.deepEqual(visible(output), [".", "."]);
  assert.equal(output.at(-1), final);
});

test("有工具但没有过滤过文本点时不抑制 result", () => {
  const final = result();
  const call = assistant("model-1", [tool()]);
  assert.deepEqual(run([call, final]), [call, final]);
});

test("正常 result 文本和错误信息、usage 全部保留", () => {
  const failure = result("工具失败。", { is_error: true, subtype: "error_during_execution", errors: ["失败详情"] });
  const output = run([assistant("model-1", [text("."), tool()]), failure]);
  assert.equal(output.at(-1), failure);
});

for (const boundary of [{ type: "error", error: "失败" }, stream({ type: "error", error: { message: "断流" } }),
  assistant("error-model", [], { error: "server_error" }), result("", { is_error: true })]) {
  test(`边界 ${boundary.type}/${boundary.error ?? ""} 排空未确认文本，终态记录不丢`, () => {
    const filter = new ClaudeToolDotFilter();
    const dot = assistant("model-1", [text(".")]);
    filter.push(dot);
    assert.deepEqual(filter.push(boundary), [dot, boundary]);
    assert.deepEqual(filter.flush(), []);
    const next = assistant("model-1", [text(".")]);
    assert.deepEqual(run([next], filter), [next]);
  });
}

test("flush 对未闭合块 fail-open，即使已看见同模型工具，也保留尾部点", () => {
  const input = [start(), blockStart(0, tool()), stop(0), blockStart(1), delta(".", 1)];
  const filter = new ClaudeToolDotFilter();
  assert.deepEqual(run(input, filter), input);
  assert.deepEqual(filter.flush(), []);
});

test("另一模型快照促使不完整块放行后，迟到 stop 不会被单独过滤", () => {
  const first = [start("first"), blockStart(0, tool()), stop(0), blockStart(1), delta(".", 1)];
  const different = assistant("second", [text("正文")]);
  const lateStop = stop(1);
  const input = [...first, different, lateStop];
  assert.deepEqual(run(input), input);
});

test("只有 stream 没有 assistant 快照也过滤 result fallback", () => {
  const input = [start(), blockStart(), delta("."), stop(), blockStart(1, tool()), stop(1), messageStop(), result()];
  assert.deepEqual(visible(run(input)), []);
});

test("result 后同一实例复用，不残留跨轮工具证据", () => {
  const filter = new ClaudeToolDotFilter();
  assert.deepEqual(visible(run([assistant("same", [text("."), tool()]), result()], filter)), []);
  const dot = assistant("same", [text(".")]);
  const final = result();
  assert.deepEqual(run([dot, final], filter), [dot, final]);
});

test("缺失 message id 和孤立 delta 保守放行", () => {
  const unknown = assistant("", [text("."), tool()]);
  const orphan = delta(".");
  assert.deepEqual(run([unknown, orphan]), [unknown, orphan]);
});

for (const options of [
  { maxBufferedRecords: 2 }, { maxBufferedBytes: 100 }, { maxMessages: 1 }, { maxBlocksPerMessage: 1 },
]) {
  test(`上限 ${JSON.stringify(options)} 溢出整段原样释放且本轮旁路`, () => {
    const input = [start(), blockStart(), delta("."), stop(), start("second"), assistant("second", [text("."), tool()]), result()];
    assert.deepEqual(run(input, new ClaudeToolDotFilter(options)), input);
  });
}

test("未滞留的普通 delta 不序列化，正常文本尽快放行", () => {
  const filter = new ClaudeToolDotFilter();
  filter.push(start());
  filter.push(blockStart());
  const normal = delta("正常文本");
  Object.defineProperty(normal, "toJSON", { value: () => { throw new Error("正常路径不应序列化"); } });
  assert.equal(filter.push(normal).at(-1), normal);
  for (let i = 0; i < 10_000; i += 1) {
    const raw = delta("文本");
    assert.deepEqual(filter.push(raw), [raw]);
  }
});

test("统一 adapter 路径不生成点卡，剩余文本/工具稳定索引，result 仍发终态", () => {
  const input = [start(), blockStart(), delta("."), stop(), blockStart(1, tool()), stop(1),
    blockStart(2), delta("已完成", 2), stop(2), messageStop(),
    assistant("model-1", [text("."), tool(), text("已完成")]), result("已完成")];
  const adapter = new ClaudeSdkTimelineAdapter();
  const events = run(input).flatMap((raw) => adapter.translate(raw, {
    sessionId: "gateway", providerSessionId: "session", turnId: "turn", receivedAt: "2026-10-30T00:00:00Z",
  }));
  const creates = events.flatMap((value) => value.type === "timeline" && value.mutation.operation === "create" ? [value.mutation.item] : []);
  const messages = creates.filter((item) => item.kind === "assistant-message");
  assert.equal(messages.length, 1);
  assert.equal(messages[0]!.itemId, buildStableRuntimeId("claude-message", "gateway", "turn", "model-1", 2));
  assert.equal(creates.filter((item) => item.kind === "tool-call").length, 1);
  assert.ok(events.some((value) => value.type === "turn-completed"));
  assert.ok(events.some((value) => value.type === "usage-updated"));
});

test("无流 adapter 的占位块不偏移后续文本索引", () => {
  const adapter = new ClaudeSdkTimelineAdapter();
  const events = run([assistant("model-1", [text("."), tool(), text("正文")])]).flatMap((raw) => adapter.translate(raw, {
    sessionId: "gateway", providerSessionId: "session", turnId: "turn",
  }));
  const messages = events.flatMap((value) => value.type === "timeline" && value.mutation.operation === "create"
    && value.mutation.item.kind === "assistant-message" ? [value.mutation.item] : []);
  assert.equal(messages.length, 1);
  assert.equal(messages[0]!.itemId, buildStableRuntimeId("claude-message", "gateway", "turn", "model-1", 2));
});
