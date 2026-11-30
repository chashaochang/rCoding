import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PROVIDER_CAPABILITIES,
  buildStableRuntimeId,
  isTimelineMutation,
  type TimelineMutation,
} from "./agent-runtime-event.js";

test("稳定运行时 ID 对相同输入保持一致并隔离类别", () => {
  const first = buildStableRuntimeId(
    "message",
    "session-1",
    "turn-1",
    "provider-message-1",
    0,
  );
  const second = buildStableRuntimeId(
    "message",
    "session-1",
    "turn-1",
    "provider-message-1",
    0,
  );
  const reasoning = buildStableRuntimeId(
    "reasoning",
    "session-1",
    "turn-1",
    "provider-message-1",
    0,
  );

  assert.equal(first, second);
  assert.notEqual(first, reasoning);
  assert.match(first, /^message-[a-f0-9]{24}$/);
});

test("时间线 mutation 只接受合法创建、追加、更新和完成操作", () => {
  const create: TimelineMutation = {
    itemId: "assistant-1",
    operation: "create",
    item: {
      itemId: "assistant-1",
      sessionId: "session-1",
      turnId: "turn-1",
      kind: "assistant-message",
      createdAt: "2026-09-07T00:00:00.000Z",
      updatedAt: "2026-09-07T00:00:00.000Z",
      text: "",
      status: "streaming",
    },
  };
  const append: TimelineMutation = {
    itemId: "assistant-1",
    operation: "append",
    field: "text",
    delta: "你好",
  };
  const complete: TimelineMutation = {
    itemId: "assistant-1",
    operation: "complete",
    patch: {
      kind: "assistant-message",
      status: "completed",
    },
  };

  assert.equal(isTimelineMutation(create), true);
  assert.equal(isTimelineMutation(append), true);
  assert.equal(isTimelineMutation(complete), true);
  assert.equal(
    isTimelineMutation({
      itemId: "assistant-1",
      operation: "append",
      field: "status",
      delta: "completed",
    }),
    false,
  );
  assert.equal(
    isTimelineMutation({
      itemId: "assistant-1",
      operation: "create",
      item: {
        itemId: "other-id",
        sessionId: "session-1",
        turnId: "turn-1",
        kind: "assistant-message",
      },
    }),
    false,
  );
  assert.equal(
    isTimelineMutation({
      itemId: "assistant-1",
      operation: "create",
      item: {
        itemId: "assistant-1",
        sessionId: "session-1",
        turnId: "turn-1",
        kind: "assistant-message",
        createdAt: "2026-09-07T00:00:00.000Z",
        updatedAt: "2026-09-07T00:00:00.000Z",
      },
    }),
    false,
  );
});

test("Provider 默认能力全部显式关闭", () => {
  assert.deepEqual(DEFAULT_PROVIDER_CAPABILITIES, {
    supportsStreaming: false,
    supportsReasoning: false,
    supportsToolCalls: false,
    supportsSessionResume: false,
    supportsInterrupt: false,
    supportsSteer: false,
    supportsPermissions: false,
    supportsModelSelection: false,
    supportsThinkingSelection: false,
    supportsSessionImport: false,
  });
});
