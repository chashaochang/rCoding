import assert from "node:assert/strict";
import test from "node:test";
import {
  assistantSessionCapability,
  buildSessionCreatePayload,
  CONVERSATION_SESSION_SECTION_KEY,
  DEVELOPMENT_SESSION_SECTION_KEY,
  isAssistantSession,
  normalizeSessionType,
  sessionGroupKey,
  sessionGroupTitle,
  sessionListSections,
} from "./console-assets/console-session-type.js";
import { workspaceSessionGroups } from "./console-assets/console-utils.js";

test("Console 会话类型兼容旧数据并生成独立助手分组", () => {
  assert.equal(normalizeSessionType(undefined), "development");
  assert.equal(normalizeSessionType("assistant"), "assistant");
  assert.equal(isAssistantSession({ sessionType: "assistant" }), true);
  assert.equal(
    sessionGroupKey({ sessionType: "assistant", workspacePath: "" }),
    "__assistant__",
  );
  assert.equal(sessionGroupTitle({ key: "__assistant__" }), "日常助手");
});

test("1000 个混合会话产生一个助手分组和研发工作区分组", () => {
  const sessions = Array.from({ length: 1_000 }, (_, index) => ({
    id: `session-${index}`,
    sessionType: index % 2 === 0 ? "development" : "assistant",
    workspacePath: index % 2 === 0 ? `/data/project-${index % 10}` : "",
    status: "completed",
    lastUpdatedAt: `2026-08-19T00:${String(index % 60).padStart(2, "0")}:00.000Z`,
  }));
  const groups = workspaceSessionGroups(sessions);
  const assistant = groups.find((group) => group.key === "__assistant__");

  assert.equal(groups.length, 6);
  assert.equal(assistant?.title, "日常助手");
  assert.equal(assistant?.workspacePath, "");
  assert.equal(assistant?.count, 500);
});

test("1000 个混合会话稳定生成对话和研发两个一级分区", () => {
  const sessions = Array.from({ length: 1_000 }, (_, index) => ({
    id: `session-${index}`,
    sessionType: index % 2 === 0 ? "development" : "assistant",
    workspacePath: index % 2 === 0 ? `/data/project-${index % 10}` : "",
    status: "completed",
    lastUpdatedAt: `2026-08-24T00:${String(index % 60).padStart(2, "0")}:00.000Z`,
  }));
  const sections = sessionListSections(workspaceSessionGroups(sessions));

  assert.deepEqual(sections.map((section) => section.key), [
    CONVERSATION_SESSION_SECTION_KEY,
    DEVELOPMENT_SESSION_SECTION_KEY,
  ]);
  assert.deepEqual(sections.map((section) => section.title), ["对话", "研发"]);
  assert.equal(sections[0]?.count, 500);
  assert.equal(sections[0]?.sessions.length, 500);
  assert.equal(sections[0]?.groups.length, 0);
  assert.equal(sections[1]?.count, 500);
  assert.equal(sections[1]?.sessions.length, 0);
  assert.equal(sections[1]?.groups.length, 5);
});

test("Console 日常助手保留具体 Codex Provider 且不携带研发权限字段", () => {
  assert.deepEqual(
    buildSessionCreatePayload({
      sessionType: "assistant",
      workspacePath: "/data/secret-project",
      prompt: "帮我查一下今天的新闻",
      provider: "codex",
      providerConfigId: "compatible-id",
      model: "gpt-5.6-sol",
      reasoningEffort: "high",
      serviceTier: "fast",
      permissionMode: "full",
      skill: "release",
    }),
    {
      sessionType: "assistant",
      prompt: "帮我查一下今天的新闻",
      provider: "codex",
      providerConfigId: "compatible-id",
      model: "gpt-5.6-sol",
      reasoningEffort: "high",
      serviceTier: "fast",
    },
  );
});

test("Console 研发会话创建请求携带 Provider、模式、权限和 Skill", () => {
  assert.deepEqual(
    buildSessionCreatePayload({
      sessionType: "development",
      workspacePath: "/data/project",
      prompt: "实现功能",
      provider: "deepseek-harness",
      providerConfigId: "harness-id",
      model: "deepseek-v4-flash",
      agentPreset: "cordis",
      permissionMode: "full",
      skill: { name: "systematic-debugging" },
    }),
    {
      sessionType: "development",
      workspacePath: "/data/project",
      prompt: "实现功能",
      provider: "deepseek-harness",
      providerConfigId: "harness-id",
      model: "deepseek-v4-flash",
      agentPreset: "cordis",
      permissionMode: "full",
      skill: { name: "systematic-debugging" },
    },
  );
});

test("Console 未知协议能力默认关闭日常助手", () => {
  assert.deepEqual(assistantSessionCapability(undefined), {
    supported: false,
    reason: "gateway_unsupported",
    codexVersion: "",
  });
  assert.deepEqual(assistantSessionCapability({
    assistantSessions: {
      supported: false,
      reason: "codex_version_too_old",
      codexVersion: "0.146.0",
    },
  }), {
    supported: false,
    reason: "codex_version_too_old",
    codexVersion: "0.146.0",
  });
  assert.equal(assistantSessionCapability({
    assistantSessions: { supported: true, reason: null },
  }).supported, true);
});
