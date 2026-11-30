import assert from "node:assert/strict";
import fs from "node:fs/promises";
import test from "node:test";
import { parseStartSessionBody } from "./session-create-request.js";

test("日常助手创建只要求 prompt 并固定 Codex Provider", () => {
  assert.deepEqual(
    parseStartSessionBody({
      sessionType: "assistant",
      prompt: "今天上海天气如何",
    }),
    {
      sessionType: "assistant",
      workspacePath: undefined,
      prompt: "今天上海天气如何",
      title: undefined,
      args: undefined,
      provider: "codex",
      runtimeConfig: {
        model: undefined,
        reasoningEffort: undefined,
        serviceTier: undefined,
        permissionMode: undefined,
      },
    },
  );
});

test("研发会话仍要求 workspacePath", () => {
  assert.throws(
    () => parseStartSessionBody({ sessionType: "development", prompt: "修复" }),
    /workspace_required/,
  );
  assert.equal(
    parseStartSessionBody({
      prompt: "修复",
      workspacePath: "/data/project",
    }).sessionType,
    "development",
  );
});

test("研发会话接受具体 Provider 配置 ID 并限制输入长度", () => {
  const parsed = parseStartSessionBody({
    sessionType: "development",
    workspacePath: "/data/project",
    prompt: "检查 Provider 绑定",
    provider: "codex",
    providerConfigId: "provider-a",
  });
  assert.equal(parsed.providerConfigId, "provider-a");
  assert.throws(
    () => parseStartSessionBody({
      workspacePath: "/data/project",
      prompt: "检查",
      providerConfigId: "x".repeat(161),
    }),
    /invalid_provider_config_id/,
  );
});

test("研发会话解析 DeepSeek Harness Agent 模式、权限和 Skill", () => {
  assert.deepEqual(
    parseStartSessionBody({
      sessionType: "development",
      workspacePath: "/data/project",
      prompt: "创建 Agent",
      provider: "deepseek-harness",
      agentPreset: "cordis",
      permissionMode: "full",
      skill: { name: "systematic-debugging" },
    }),
    {
      sessionType: "development",
      workspacePath: "/data/project",
      prompt: "创建 Agent",
      title: undefined,
      args: undefined,
      provider: "deepseek-harness",
      runtimeConfig: {
        model: undefined,
        reasoningEffort: undefined,
        serviceTier: undefined,
        permissionMode: "full",
      },
      skillName: "systematic-debugging",
      agentPreset: "cordis",
    },
  );
});

test("DeepSeek Harness Agent 模式输入保持有界且拒绝 NUL 字符", () => {
  const baseRequest = {
    sessionType: "development",
    workspacePath: "/data/project",
    prompt: "创建 Agent",
    provider: "deepseek-harness",
  };
  assert.equal(
    parseStartSessionBody({ ...baseRequest, agentPreset: "   " }).agentPreset,
    undefined,
  );
  assert.throws(
    () => parseStartSessionBody({ ...baseRequest, agentPreset: "x".repeat(161) }),
    /invalid_agent_preset/,
  );
  assert.throws(
    () => parseStartSessionBody({ ...baseRequest, agentPreset: "cordis\0unsafe" }),
    /invalid_agent_preset/,
  );
});

test("日常助手拒绝研发 Provider、Skill 和权限模式", () => {
  assert.throws(
    () => parseStartSessionBody({
      sessionType: "assistant",
      prompt: "你好",
      provider: "claude-code",
    }),
    /assistant_provider_must_be_codex/,
  );
  assert.throws(
    () => parseStartSessionBody({
      sessionType: "assistant",
      prompt: "你好",
      skill: { name: "systematic-debugging" },
    }),
    /assistant_skill_unsupported/,
  );
  assert.throws(
    () => parseStartSessionBody({
      sessionType: "assistant",
      prompt: "你好",
      permissionMode: "full",
    }),
    /assistant_permission_fixed/,
  );
});

test("Gateway 创建会话把缺少 Provider 模型映射为稳定错误", async () => {
  const source = await fs.readFile(new URL("./index.ts", import.meta.url), "utf8");
  const routeStart = source.indexOf(
    'if (method === "POST" && url === "/sessions")',
  );
  const routeEnd = source.indexOf('\n  if (method === "POST") {', routeStart);
  assert.notEqual(routeStart, -1);
  assert.notEqual(routeEnd, -1);
  const createRoute = source.slice(routeStart, routeEnd);

  assert.match(createRoute, /writeJson\(res, status,/);
  assert.match(
    createRoute,
    /errorMessage === SESSION_MODEL_REQUIRED_ERROR[\s\S]*?SESSION_MODEL_REQUIRED_ERROR/,
  );
  assert.match(createRoute, /当前 Provider 没有可用模型，请先配置模型。/);
});

test("Gateway 创建会话为工作目录边界错误返回稳定状态和错误码", async () => {
  const source = await fs.readFile(new URL("./index.ts", import.meta.url), "utf8");
  const routeStart = source.indexOf(
    'if (method === "POST" && url === "/sessions")',
  );
  const routeEnd = source.indexOf('\n  if (method === "POST") {', routeStart);
  const createRoute = source.slice(routeStart, routeEnd);

  assert.match(createRoute, /workspace_not_allowed/);
  assert.match(createRoute, /workspace_not_directory/);
  assert.match(createRoute, /status = errorMessage === "workspace_not_allowed" \? 403 : 400/);
});
