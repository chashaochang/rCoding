import test from "node:test";
import assert from "node:assert/strict";
import { ClaudeSdkTimelineAdapter, type ClaudeTimelineContext } from "./claude-sdk-timeline-adapter.js";
import { AgentTimelineProjector } from "./agent-timeline-projector.js";
import type { AgentRuntimeEvent, ToolCallTimelineItemDraft } from "./agent-runtime-event.js";

const context: ClaudeTimelineContext = {
  sessionId: "session", providerSessionId: "provider", turnId: "turn", permissionMode: "auto",
};
const denial = (id: string, extra: Record<string, unknown> = {}) => ({
  type: "system", subtype: "permission_denied", tool_use_id: id, tool_name: "Bash", ...extra,
});
const result = (entries: unknown[]) => ({ type: "result", subtype: "success", permission_denials: entries });
const assistant = (id: string) => ({ type: "assistant", message: { id: `message-${id}`, content: [
  { type: "tool_use", id, name: "Bash", input: { command: "npm test" } },
] } });
const toolResult = (id: string, isError = true) => ({ type: "user", message: { content: [
  { type: "tool_result", tool_use_id: id, content: "permission denied", is_error: isError },
] } });
function toolMutations(events: AgentRuntimeEvent[]) {
  return events.flatMap((event) => event.type === "timeline" && (
    event.mutation.operation === "create" ? event.mutation.item.kind === "tool-call"
      : event.mutation.operation !== "append" && event.mutation.patch.kind === "tool-call"
  ) ? [event.mutation] : []);
}
function cards(events: AgentRuntimeEvent[]) {
  const projector = new AgentTimelineProjector();
  for (const event of events) projector.apply(event);
  return toolMutations(events).filter((mutation) => mutation.operation === "create")
    .map((mutation) => projector.get(mutation.itemId) as ToolCallTimelineItemDraft);
}

test("实时拒绝保留决策原因和来源，轮末补输入且不覆盖模式快照", () => {
  const adapter = new ClaudeSdkTimelineAdapter();
  const events = adapter.translate(denial("call", {
    decision_reason: "禁止写入系统路径", message: "工具执行被拒绝", decision_reason_type: "classifier",
    permission_mode: "default",
  }), context);
  const first = cards(events)[0]!;
  assert.deepEqual(first.permissionDenied, { mode: "auto", reason: "禁止写入系统路径", source: "classifier" });
  events.push(...adapter.translate(result([{ tool_use_id: "call", tool_name: "Bash", tool_input: { command: "npm test" } }]), {
    ...context, permissionMode: "bypassPermissions",
  }));
  const mutations = toolMutations(events);
  assert.equal(mutations.filter((m) => m.operation === "create").length, 1);
  const patch = mutations.at(-1)!;
  assert.ok(patch.operation === "complete" && patch.patch.kind === "tool-call");
  assert.deepEqual(patch.patch.permissionDenied, first.permissionDenied);
  const card = cards(events)[0]!;
  assert.equal(card.status, "failed");
  assert.deepEqual(card.detail, { type: "shell", command: "npm test" });
  assert.ok(events.some((event) => event.type === "turn-completed"));
  assert.ok(!events.some((event) => event.type === "turn-failed"));
  assert.deepEqual(adapter.finalizeTurn(context, "completed"), []);
});

test("轮末缺失工具直接出失败卡，同帧和多 result 按 callId 去重且事件 ID 不碰撞", () => {
  const adapter = new ClaudeSdkTimelineAdapter();
  const entries = ["a", "b"].map((id) => ({ tool_use_id: id, tool_name: "Read", tool_input: { file_path: `/${id}` } }));
  const first = adapter.translate(result([...entries, entries[0], null, {}, { tool_name: "Bash" }]), context);
  const tools = cards(first);
  assert.equal(tools.length, 2);
  assert.equal(new Set(first.map((event) => event.eventId)).size, first.length);
  assert.deepEqual(tools.map((tool) => tool.detail), [{ type: "read", path: "/a" }, { type: "read", path: "/b" }]);
  for (const tool of tools) {
    assert.equal(tool.status, "failed");
    assert.deepEqual(tool.permissionDenied, { mode: "auto", reason: "工具权限被拒绝" });
  }
  assert.equal(toolMutations(adapter.translate(result(entries), { ...context, permissionMode: "default" })).length, 0);
});

test("同一 result 重复记录可逐次补全详情，后到实时拒绝补决策原因", () => {
  const adapter = new ClaudeSdkTimelineAdapter();
  const events = adapter.translate(assistant("call"), context);
  const supplemented = adapter.translate(result([
    { tool_use_id: "call", tool_name: "Bash", tool_input: { command: "npm test" } },
    { tool_use_id: "call", tool_name: "Bash", tool_input: { command: "npm test", cwd: "/project" } },
  ]), context);
  assert.equal(toolMutations(supplemented).length, 2);
  assert.equal(new Set(supplemented.map((event) => event.eventId)).size, supplemented.length);
  events.push(...supplemented, ...adapter.translate(denial("call", {
    decision_reason: "拒绝执行", decision_reason_type: "classifier",
  }), context));
  const card = cards(events)[0]!;
  assert.deepEqual(card.detail, { type: "shell", command: "npm test", cwd: "/project" });
  assert.deepEqual(card.permissionDenied, { mode: "auto", reason: "拒绝执行", source: "classifier" });
});

test("已存在的工具收到实时拒绝后使用含详情与元数据的 patch", () => {
  const adapter = new ClaudeSdkTimelineAdapter();
  const events = adapter.translate(assistant("call"), context);
  const denied = adapter.translate(denial("call", {
    tool_input: { command: "npm run build" }, decision_reason_type: "rule", decision_reason: "规则禁止",
  }), context);
  const mutation = toolMutations(denied)[0]!;
  assert.ok(mutation.operation === "complete" && mutation.patch.kind === "tool-call");
  assert.deepEqual(mutation.patch.detail, { type: "shell", command: "npm run build" });
  assert.deepEqual(mutation.patch.permissionDenied, { mode: "auto", reason: "规则禁止", source: "rule" });
  assert.equal(cards([...events, ...denied]).length, 1);
});

test("缺失 tool_use 的 hook 等价拒绝能直接出卡，迟到 assistant 和 tool_result 不丢拒绝", () => {
  for (const isError of [true, false]) {
    const adapter = new ClaudeSdkTimelineAdapter();
    const events = adapter.translate(denial("call", {
      tool_input: { command: "npm test" }, decision_reason: "自动分类拒绝", decision_reason_type: "classifier",
    }), context);
    events.push(...adapter.translate(toolResult("call", isError), context));
    events.push(...adapter.translate(assistant("call"), context));
    events.push(...adapter.translate({ type: "stream_event", event: {
      type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "call", name: "Bash", input: {} },
    } }, context));
    events.push(...adapter.translate({ type: "stream_event", event: {
      type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: '{"command":"npm test"}' },
    } }, context));
    events.push(...adapter.translate({ type: "stream_event", event: { type: "content_block_stop", index: 0 } }, context));
    const all = cards(events);
    assert.equal(all.length, 1);
    assert.equal(all[0]!.status, "failed");
    assert.deepEqual(all[0]!.permissionDenied, { mode: "auto", reason: "自动分类拒绝", source: "classifier" });
    assert.deepEqual(all[0]!.detail, { type: "shell", command: "npm test", output: "permission denied" });
    for (const mutation of toolMutations(events)) {
      if (mutation.operation === "create") assert.ok(mutation.item.kind === "tool-call" && mutation.item.permissionDenied);
      else if (mutation.operation !== "append") assert.ok(mutation.patch.kind === "tool-call" && mutation.patch.permissionDenied);
    }
  }
});

test("轮末补报采用工具调用时模式，实时拒绝采用拒绝时实际模式，原始模式可兜底", () => {
  const adapter = new ClaudeSdkTimelineAdapter();
  adapter.translate(assistant("old"), { ...context, permissionMode: "dontAsk" });
  const old = toolMutations(adapter.translate(result([{ tool_use_id: "old", tool_name: "Bash" }]), context))[0]!;
  assert.ok(old.operation === "complete" && old.patch.kind === "tool-call");
  assert.equal(old.patch.permissionDenied?.mode, "dontAsk");
  adapter.translate(assistant("live"), { ...context, permissionMode: "dontAsk" });
  const live = toolMutations(adapter.translate(denial("live"), context))[0]!;
  assert.ok(live.operation === "complete" && live.patch.kind === "tool-call");
  assert.equal(live.patch.permissionDenied?.mode, "auto");
  const fallback = cards(adapter.translate(denial("raw", { permission_mode: "default" }), { ...context, permissionMode: undefined }))[0]!;
  assert.equal(fallback.permissionDenied?.mode, "default");
});

test("普通错误不推测权限拒绝，显式子 Agent 拒绝不污染主轮，轮次与会话独立", () => {
  const adapter = new ClaudeSdkTimelineAdapter();
  const error = cards(adapter.translate(toolResult("normal"), context))[0]!;
  assert.equal(error.permissionDenied, undefined);
  for (const owner of [{ agent_id: "child" }, { parent_tool_use_id: "parent" }]) {
    assert.deepEqual(adapter.translate(denial("child-call", owner), context), []);
    assert.equal(toolMutations(adapter.translate(result([{ tool_use_id: "child-call", ...owner }]), context)).length, 0);
  }
  const first = cards(adapter.translate(denial("call"), context))[0]!;
  const second = cards(adapter.translate(denial("call"), { ...context, turnId: "other" }))[0]!;
  const third = cards(adapter.translate(denial("call"), { ...context, sessionId: "other" }))[0]!;
  assert.equal(new Set([first.itemId, second.itemId, third.itemId]).size, 3);
});

test("批量拒绝只按本帧 callId 查询并复用 128 轮裁剪策略", () => {
  const adapter = new ClaudeSdkTimelineAdapter();
  const entries = Array.from({ length: 2000 }, (_, i) => ({ tool_use_id: `call-${i}`, tool_name: "Bash", tool_input: { command: "true" } }));
  assert.equal(toolMutations(adapter.translate(result(entries), context)).length, entries.length);
  assert.equal(toolMutations(adapter.translate(result(entries), context)).length, 0);
  for (let i = 0; i < 128; i++) adapter.translate(denial("call"), { ...context, turnId: `next-${i}` });
  // 超出轮次缓存后重新建立状态，去重窗口与原有适配器一致。
  assert.equal(toolMutations(adapter.translate(result([entries[0]]), context)).length, 1);
});
