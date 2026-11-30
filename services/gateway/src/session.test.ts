import assert from "node:assert/strict";
import test from "node:test";
import {
  SESSION_REASONING_EFFORT_MESSAGE,
  SESSION_REASONING_EFFORTS,
  parseSessionMemoryMode,
  parseSessionPermissionMode,
  parseSessionReasoningEffort,
  parseSessionServiceTier,
  parseSessionType,
  sessionTypeOf,
} from "./session.js";

test("会话类型兼容旧数据并拒绝未知值", () => {
  assert.equal(parseSessionType(undefined), "development");
  assert.equal(parseSessionType("development"), "development");
  assert.equal(parseSessionType("assistant"), "assistant");
  assert.throws(() => parseSessionType("chat"), /unsupported_session_type/);

  assert.equal(sessionTypeOf({}), "development");
  assert.equal(sessionTypeOf({ sessionType: "assistant" }), "assistant");
});

test("会话权限模式只接受三档稳定业务值", () => {
  assert.equal(parseSessionPermissionMode("ask"), "ask");
  assert.equal(parseSessionPermissionMode("auto"), "auto");
  assert.equal(parseSessionPermissionMode("full"), "full");
  assert.equal(parseSessionPermissionMode(""), undefined);
  assert.equal(parseSessionPermissionMode(undefined), undefined);
  assert.throws(
    () => parseSessionPermissionMode("danger-full-access"),
    /unsupported_permission_mode/,
  );
});

test("会话记忆模式只接受 Codex 原生支持的取值", () => {
  assert.equal(parseSessionMemoryMode("enabled"), "enabled");
  assert.equal(parseSessionMemoryMode("disabled"), "disabled");
  assert.throws(
    () => parseSessionMemoryMode("inherit"),
    /memoryMode 仅支持 enabled、disabled/,
  );
});

test("parses the shared reasoning effort protocol including max", () => {
  assert.equal(parseSessionReasoningEffort("max"), "max");
  assert.equal(parseSessionReasoningEffort("ultra"), "ultra");
  assert.equal(parseSessionReasoningEffort(""), undefined);
  assert.equal(parseSessionReasoningEffort(null), undefined);

  assert.equal(parseSessionReasoningEffort("NativeTurbo"), "NativeTurbo");
  assert.throws(
    () => parseSessionReasoningEffort("bad\nid"),
    /unsupported_reasoning_effort/,
  );
  assert.equal(
    SESSION_REASONING_EFFORT_MESSAGE,
    "reasoningEffort 必须是模型声明的推理档位",
  );
});

test("会话速度只接受 fast，空值按标准模式处理", () => {
  assert.equal(parseSessionServiceTier("fast"), "fast");
  assert.equal(parseSessionServiceTier(""), undefined);
  assert.equal(parseSessionServiceTier(null), undefined);
  assert.equal(parseSessionServiceTier(undefined), undefined);

  assert.throws(
    () => parseSessionServiceTier("priority"),
    /unsupported_service_tier/,
  );
});
