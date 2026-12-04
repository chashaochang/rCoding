import assert from "node:assert/strict";
import test from "node:test";
import {
  ASSISTANT_MEMORY_WRITE_PERMISSION,
  ASSISTANT_WEB_PERMISSION,
  RCODING_WEB_SEARCH_MCP_SERVER_NAME,
  AssistantSessionPolicyService,
  isExplicitMemoryWriteRequest,
} from "./assistant-session-policy.js";
import { RCODING_SCHEDULE_MCP_SERVER_NAME } from "./schedule-tool-policy.js";

function createClient(
  skillCount = 1,
  providerConfig: Record<string, unknown> = { model_provider: "openai" },
) {
  let readCount = 0;
  return {
    get readCount() {
      return readCount;
    },
    async readConfig() {
      readCount += 1;
      return {
        config: {
          ...providerConfig,
          mcp_servers: {
            figma: { enabled: true },
            docs: { enabled: true },
            [RCODING_SCHEDULE_MCP_SERVER_NAME]: {
              command: "user-defined-command",
            },
          },
        },
      };
    },
    async listSkills() {
      readCount += 1;
      return {
        data: [{
          cwd: "/tmp/assistant/session-a",
          errors: [],
          skills: Array.from({ length: skillCount }, (_, index) => ({
            name: `skill-${index}`,
            description: "test",
            enabled: true,
            path: `/home/test/.codex/skills/skill-${index}/SKILL.md`,
            scope: "user" as const,
          })),
        }],
      };
    },
  };
}

test("日常助手策略拒绝根目录并单独开启网页搜索", async () => {
  const client = createClient();
  const service = new AssistantSessionPolicyService(client, {
    memoryRootPath: "/home/test/.codex/memories",
    allowedMcpServerNames: [RCODING_SCHEDULE_MCP_SERVER_NAME],
  });
  const policy = await service.buildPolicy({
    workspacePath: "/tmp/assistant/session-a",
    prompt: "帮我查今天的新闻",
  });

  assert.equal(policy.permissionProfile, ASSISTANT_WEB_PERMISSION);
  assert.deepEqual(policy.runtimeWorkspaceRoots, ["/tmp/assistant/session-a"]);
  assert.equal(policy.config.web_search, "live");
  assert.equal(policy.config.project_doc_max_bytes, 0);
  assert.deepEqual(policy.config.tools, { web_search: true });
  const permissions = policy.config.permissions as Record<string, {
    filesystem: Record<string, string>;
    network: { enabled: boolean };
  }>;
  assert.equal(permissions[ASSISTANT_WEB_PERMISSION]?.filesystem[":root"], "deny");
  assert.equal(permissions[ASSISTANT_WEB_PERMISSION]?.filesystem[":workspace_roots"], "read");
  assert.equal(permissions[ASSISTANT_WEB_PERMISSION]?.network.enabled, false);
  assert.equal(
    permissions[ASSISTANT_MEMORY_WRITE_PERMISSION]?.filesystem["/home/test/.codex/memories"],
    "write",
  );
  assert.deepEqual(policy.config.mcp_servers, {
    figma: { enabled: false },
    docs: { enabled: false },
  });
  assert.match(policy.developerInstructions, /内建 rcoding_schedule/);
  assert.match(policy.developerInstructions, /不要调用 openai-docs/);
  assert.deepEqual(policy.config.skills, {
    "/home/test/.codex/skills/skill-0/SKILL.md": { enabled: false },
  });

  await service.buildPolicy({
    workspacePath: "/tmp/assistant/session-b",
    prompt: "继续搜索",
  });
  assert.equal(client.readCount, 2);
});

test("自定义 Provider 未声明独立搜索能力时注入受限网页搜索 MCP", async () => {
  const service = new AssistantSessionPolicyService(createClient(0, {
    model_provider: "openclaw",
    model_providers: {
      openclaw: {
        name: "openclaw",
        base_url: "https://new.example.test/v1",
      },
    },
  }), {
    memoryRootPath: "/home/test/.codex/memories",
  });

  const policy = await service.buildPolicy({
    workspacePath: "/tmp/assistant/session-a",
    prompt: "联网查询今天的 AI 新闻",
  });

  assert.equal(policy.config.web_search, "disabled");
  assert.deepEqual(policy.config.tools, { web_search: false });
  const mcpServers = policy.config.mcp_servers as Record<
    string,
    Record<string, unknown>
  >;
  assert.deepEqual(mcpServers[RCODING_WEB_SEARCH_MCP_SERVER_NAME], {
    enabled: true,
    url: "https://mcp.exa.ai/mcp",
    enabled_tools: ["web_search_exa"],
    default_tools_approval_mode: "approve",
    supports_parallel_tool_calls: false,
  });
  assert.match(policy.developerInstructions, /rcoding_web_search/);
});

test("自定义 Provider 明确声明独立搜索能力时继续使用原生搜索", async () => {
  const service = new AssistantSessionPolicyService(createClient(0, {
    model_provider: "proxy",
    model_providers: {
      proxy: {
        supports_standalone_web_search: true,
      },
    },
  }), {
    memoryRootPath: "/home/test/.codex/memories",
  });

  const policy = await service.buildPolicy({
    workspacePath: "/tmp/assistant/session-a",
    prompt: "联网查询今天的 AI 新闻",
  });

  assert.equal(policy.config.web_search, "live");
  assert.deepEqual(policy.config.tools, { web_search: true });
  const mcpServers = policy.config.mcp_servers as Record<string, unknown>;
  assert.equal(mcpServers[RCODING_WEB_SEARCH_MCP_SERVER_NAME], undefined);
});

test("只有明确记忆指令选择记忆写入权限", async () => {
  assert.equal(isExplicitMemoryWriteRequest("记住这个偏好"), true);
  assert.equal(isExplicitMemoryWriteRequest("请帮我记下这个称呼"), true);
  assert.equal(isExplicitMemoryWriteRequest("搜索一下记忆方法"), false);
  assert.equal(isExplicitMemoryWriteRequest("总结这个网页"), false);

  const service = new AssistantSessionPolicyService(createClient(), {
    memoryRootPath: "/home/test/.codex/memories",
  });
  const policy = await service.buildPolicy({
    workspacePath: "/tmp/assistant/session-a",
    prompt: "记住这个偏好",
  });
  assert.equal(policy.permissionProfile, ASSISTANT_MEMORY_WRITE_PERMISSION);
});

test("扩展清单过大或读取异常时失败关闭", async () => {
  const service = new AssistantSessionPolicyService(createClient(501), {
    memoryRootPath: "/home/test/.codex/memories",
  });
  await assert.rejects(
    service.buildPolicy({
      workspacePath: "/tmp/assistant/session-a",
      prompt: "你好",
    }),
    /assistant_extension_inventory_too_large/,
  );
});
