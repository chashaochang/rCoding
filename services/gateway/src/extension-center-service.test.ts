import assert from "node:assert/strict";
import { test } from "node:test";
import type { StoredProviderConfig } from "./provider-config.js";
import type { RemoteSession } from "./session.js";
import {
  ExtensionCenterNotFoundError,
  ExtensionCenterService,
  ExtensionCenterValidationError,
  type ExtensionClaudeCodeCatalog,
  type ExtensionCodexCatalog,
  type ExtensionDeepSeekHarnessCatalog,
  type ExtensionPiAgentCatalog,
} from "./extension-center-service.js";

const now = "2026-09-11T00:00:00.000Z";

function provider(
  input: Partial<StoredProviderConfig> & Pick<StoredProviderConfig, "id" | "type">,
): StoredProviderConfig {
  const base = {
    displayName: input.id,
    models: [],
    modelsSource: "manual" as const,
    updatedAt: now,
    order: 0,
  };
  if (input.type === "codex") {
    return {
      ...base,
      id: input.id,
      type: "codex",
      providerName: "openai",
      baseUrl: "https://example.com/v1",
      ...input,
    } as StoredProviderConfig;
  }
  if (input.type === "openai-compatible") {
    return {
      ...base,
      id: input.id,
      type: "openai-compatible",
      providerName: "custom",
      baseUrl: "https://example.com/v1",
      ...input,
    } as StoredProviderConfig;
  }
  if (input.type === "claude-code") {
    return {
      ...base,
      id: input.id,
      type: "claude-code",
      enabled: true,
      command: "claude",
      homePath: "",
      defaultModel: "",
      permissionMode: "default",
      autoApprove: false,
      ...input,
    } as StoredProviderConfig;
  }
  if (input.type === "deepseek-harness") {
    return {
      ...base,
      id: input.id,
      type: "deepseek-harness",
      enabled: true,
      command: "dsh",
      defaultModel: "",
      baseUrl: "http://127.0.0.1:3080",
      ...input,
    } as StoredProviderConfig;
  }
  return {
    ...base,
    id: input.id,
    type: "pi-agent",
    enabled: true,
    modelProvider: "openai",
    defaultModel: "",
    thinkingLevel: "medium",
    trustMode: "manual",
    ...input,
  } as StoredProviderConfig;
}

function createCodexCatalog() {
  const calls: string[] = [];
  const value = (name: string) => {
    calls.push(name);
    return Promise.resolve({ items: [{ name }], truncated: false, errors: [] });
  };
  const catalog: ExtensionCodexCatalog = {
    listSkills: (_cwd, refresh) => value(`skills:${String(refresh)}`),
    listPlugins: (_cwds, refresh) => value(`plugins:${String(refresh)}`),
    listMcpServers: () => value("mcp"),
    refreshMcpServers: () => value("mcp:refresh"),
    listApps: (refresh) => value(`apps:${String(refresh)}`),
    listHooks: (_cwd, refresh) => value(`hooks:${String(refresh)}`),
  };
  return { catalog, calls };
}

function remoteSession(
  input: Pick<RemoteSession, "id" | "providerConfigId" | "providerSessionId" | "workspacePath" | "lastUpdatedAt">
    & Partial<RemoteSession>,
): RemoteSession {
  return {
    title: input.id,
    status: "completed",
    command: "dsh",
    args: [],
    prompt: "测试",
    createdAt: input.lastUpdatedAt,
    ...input,
  };
}

test("扩展来源按真实 Runtime 枚举并合并 Codex 模型 Provider", async () => {
  const providers = [
    provider({ id: "codex-1", type: "codex", order: 1 }),
    provider({ id: "openai-1", type: "openai-compatible", order: 2 }),
    provider({ id: "claude-1", type: "claude-code", order: 3 }),
    provider({ id: "dsh-1", type: "deepseek-harness", order: 4 }),
    provider({ id: "pi-1", type: "pi-agent", order: 5 }),
  ];
  const { catalog } = createCodexCatalog();
  const service = new ExtensionCenterService(
    {
      getAllProviders: () => providers,
      getStored: (id) => providers.find((item) => item.id === id),
    },
    { listSessions: () => [] },
    catalog,
    { isPiAgentInstalled: async () => false },
  );

  const sources = await service.listSources();
  assert.deepEqual(sources.map((item) => item.sourceId), [
    "codex:gateway",
    "claude-code:claude-1",
    "deepseek-harness:dsh-1",
    "pi-agent:pi-1",
  ]);
  assert.deepEqual(
    sources[0]?.categories.map((item) => item.id),
    ["plugins", "skills", "apps", "mcp", "hooks"],
  );
  // 未注入 Claude 扩展目录时如实报告不可用，不再伪装成“来源隔离”。
  assert.equal(sources[1]?.availability, "unavailable");
  assert.equal(sources[3]?.availability, "unavailable");
  assert.equal(sources[3]?.categories[0]?.mode, "unavailable");
});

test("Codex 统一分类复用旧服务并校验工作区", async () => {
  const { catalog, calls } = createCodexCatalog();
  const service = new ExtensionCenterService(
    { getAllProviders: () => [], getStored: () => undefined },
    { listSessions: () => [] },
    catalog,
  );

  const plugins = await service.listCategory("codex:gateway", "plugins", {
    cwd: "/data/project",
    refresh: true,
  });
  assert.equal(plugins.items[0] && (plugins.items[0] as { name: string }).name, "plugins:true");
  const mcp = await service.listCategory("codex:gateway", "mcp", { refresh: true });
  assert.equal(mcp.items[0] && (mcp.items[0] as { name: string }).name, "mcp:refresh");
  assert.deepEqual(calls, ["plugins:true", "mcp:refresh"]);
  await assert.rejects(
    service.listCategory("codex:gateway", "skills"),
    ExtensionCenterValidationError,
  );
});

test("Claude Code 读取用户级与工作区扩展目录并要求工作区", async () => {
  const claude = provider({
    id: "claude-1",
    type: "claude-code",
    baseUrl: "https://api.example.com",
    apiKey: "secret-key",
  });
  const calls: Array<{ baseUrl?: string; revision: string; cwd: string; category: string; refresh?: boolean }> = [];
  const claudeCatalog: ExtensionClaudeCodeCatalog = {
    list: async (runtime, revision, cwd, category, refresh) => {
      calls.push({ baseUrl: runtime.baseUrl, revision, cwd, category, refresh });
      return {
        items: [{ kind: "claude-skill", id: `skill:global:${category}`, name: category, scope: "global" }],
        truncated: false,
        errors: [],
      };
    },
  };
  const { catalog } = createCodexCatalog();
  const service = new ExtensionCenterService(
    { getAllProviders: () => [claude], getStored: () => claude },
    { listSessions: () => [] },
    catalog,
    { claudeCodeCatalog: claudeCatalog },
  );

  const source = (await service.listSources())
    .find((item) => item.sourceId === "claude-code:claude-1");
  assert.equal(source?.availability, "available");
  assert.deepEqual(source?.categories.map((item) => [item.id, item.mode, item.requiresWorkspace]), [
    ["skills", "read", true],
    ["agents", "read", true],
    ["mcp", "read", true],
  ]);

  const skills = await service.listCategory("claude-code:claude-1", "skills", {
    cwd: "/data/project",
    refresh: true,
  });
  assert.equal(skills.mode, "read");
  assert.equal((skills.items[0] as { name: string }).name, "skills");
  await service.listCategory("claude-code:claude-1", "agents", { cwd: "/data/project" });
  assert.deepEqual(calls.map((call) => [call.category, call.cwd, call.refresh]), [
    ["skills", "/data/project", true],
    ["agents", "/data/project", undefined],
  ]);
  // 使用 Provider 的连接信息与修订号，配置变更后不会命中旧缓存。
  assert.equal(calls[0]?.baseUrl, "https://api.example.com");
  assert.equal(calls[0]?.revision, `claude-1\0${now}`);

  await assert.rejects(
    service.listCategory("claude-code:claude-1", "mcp"),
    ExtensionCenterValidationError,
  );
  await assert.rejects(
    service.listCategory("claude-code:claude-1", "hooks", { cwd: "/data/project" }),
    ExtensionCenterNotFoundError,
  );
});

test("Claude Code 读取失败时返回有界的不可用错误", async () => {
  const claude = provider({ id: "claude-1", type: "claude-code" });
  const { catalog } = createCodexCatalog();
  const service = new ExtensionCenterService(
    { getAllProviders: () => [claude], getStored: () => claude },
    { listSessions: () => [] },
    catalog,
    {
      claudeCodeCatalog: {
        list: async () => {
          throw new Error("claude_extensions_timeout");
        },
      },
    },
  );
  await assert.rejects(
    service.listCategory("claude-code:claude-1", "skills", { cwd: "/data/project" }),
    (error: Error) => error.message === "claude_extensions_timeout",
  );
});

test("停用的 Claude Code Provider 只返回状态分类", async () => {
  const claude = provider({ id: "claude-1", type: "claude-code", enabled: false });
  const { catalog } = createCodexCatalog();
  const service = new ExtensionCenterService(
    { getAllProviders: () => [claude], getStored: () => claude },
    { listSessions: () => [] },
    catalog,
    { claudeCodeCatalog: { list: async () => ({ items: [], truncated: false, errors: [] }) } },
  );
  const source = (await service.listSources())
    .find((item) => item.sourceId === "claude-code:claude-1");
  assert.equal(source?.availability, "disabled");
  const status = await service.listCategory("claude-code:claude-1", "status");
  assert.equal((status.items[0] as { kind: string }).kind, "runtime-status");
});

test("DeepSeek Harness 分类复用远端目录并只选择最近的匹配会话", async () => {
  const dsh = provider({ id: "dsh-1", type: "deepseek-harness" });
  const { catalog } = createCodexCatalog();
  const calls: string[] = [];
  const dshCatalog: ExtensionDeepSeekHarnessCatalog = {
    listPlugins: async (_provider, refresh) => {
      calls.push(`plugins:${String(refresh)}`);
      return { items: [{ kind: "deepseek-plugin", id: "plugin", name: "plugin" }], truncated: false, errors: [] };
    },
    listAgentPresets: async (_provider, refresh) => {
      calls.push(`presets:${String(refresh)}`);
      return { items: [{ kind: "deepseek-agent-preset", id: "cordis", name: "创造模式" }], truncated: false, errors: [] };
    },
    listSkills: async (_provider, sessionId) => {
      calls.push(`skills:${sessionId}`);
      return { items: [{ kind: "deepseek-skill", id: "debug", name: "debug" }], truncated: false, errors: [] };
    },
  };
  const sessions = [
    remoteSession({
      id: "wrong-provider",
      providerConfigId: "dsh-other",
      providerSessionId: "harness-wrong-provider",
      workspacePath: "/data/project",
      lastUpdatedAt: "2026-09-11T03:00:00.000Z",
    }),
    remoteSession({
      id: "older",
      provider: "deepseek-harness",
      providerConfigId: "dsh-1",
      providerSessionId: "harness-old",
      workspacePath: "/data/project",
      lastUpdatedAt: "2026-09-11T01:00:00.000Z",
    }),
    remoteSession({
      id: "newer",
      provider: "deepseek-harness",
      providerConfigId: "dsh-1",
      providerSessionId: "harness-new",
      workspacePath: "/data/project",
      lastUpdatedAt: "2026-09-11T02:00:00.000Z",
    }),
  ];
  const service = new ExtensionCenterService(
    { getAllProviders: () => [dsh], getStored: () => dsh },
    { listSessions: () => sessions },
    catalog,
    { deepSeekHarnessCatalog: dshCatalog },
  );

  const plugins = await service.listCategory("deepseek-harness:dsh-1", "plugins", { refresh: true });
  const presets = await service.listCategory("deepseek-harness:dsh-1", "agent-presets");
  const skills = await service.listCategory("deepseek-harness:dsh-1", "skills", { cwd: "/data/project" });

  assert.equal(plugins.items[0] && (plugins.items[0] as { id: string }).id, "plugin");
  assert.equal(presets.items[0] && (presets.items[0] as { id: string }).id, "cordis");
  assert.equal(skills.items[0] && (skills.items[0] as { id: string }).id, "debug");
  assert.deepEqual(calls, ["plugins:true", "presets:undefined", "skills:harness-new"]);
});

test("DeepSeek Harness 没有匹配会话时保持 context-required 且不访问远端 Skill", async () => {
  const dsh = provider({ id: "dsh-1", type: "deepseek-harness" });
  const { catalog } = createCodexCatalog();
  let skillCalls = 0;
  const dshCatalog: ExtensionDeepSeekHarnessCatalog = {
    listPlugins: async () => ({ items: [], truncated: false, errors: [] }),
    listAgentPresets: async () => ({ items: [], truncated: false, errors: [] }),
    listSkills: async () => {
      skillCalls += 1;
      return { items: [], truncated: false, errors: [] };
    },
  };
  const service = new ExtensionCenterService(
    { getAllProviders: () => [dsh], getStored: () => dsh },
    { listSessions: () => [] },
    catalog,
    { deepSeekHarnessCatalog: dshCatalog },
  );

  const result = await service.listCategory(
    "deepseek-harness:dsh-1",
    "skills",
    { cwd: "/data/project" },
  );

  assert.equal(result.mode, "context-required");
  assert.deepEqual(result.items, []);
  assert.match(result.statusMessage ?? "", /已有的 DeepSeek Harness 会话/);
  assert.equal(skillCalls, 0);
});

test("PI Agent 已安装时读取只读分类，未安装时只返回不可用状态", async () => {
  const pi = provider({ id: "pi-1", type: "pi-agent" });
  const { catalog } = createCodexCatalog();
  const calls: string[] = [];
  const piCatalog: ExtensionPiAgentCatalog = {
    listExtensions: async (cwd) => {
      calls.push(`extensions:${cwd}`);
      return { items: [{ kind: "pi-extension", id: "ext", name: "ext" }], truncated: false, errors: [] };
    },
    listSkills: async (cwd) => {
      calls.push(`skills:${cwd}`);
      return { items: [{ kind: "pi-skill", id: "skill", name: "skill" }], truncated: false, errors: [] };
    },
    listPrompts: async (cwd) => {
      calls.push(`prompts:${cwd}`);
      return { items: [{ kind: "pi-prompt", id: "prompt", name: "prompt" }], truncated: false, errors: [] };
    },
  };
  const installed = new ExtensionCenterService(
    { getAllProviders: () => [pi], getStored: () => pi },
    { listSessions: () => [] },
    catalog,
    {
      isPiAgentInstalled: async () => true,
      piAgentCatalog: piCatalog,
    },
  );

  const extensions = await installed.listCategory(
    "pi-agent:pi-1",
    "extensions",
    { cwd: "/data/project" },
  );
  assert.equal((extensions.items[0] as { id: string } | undefined)?.id, "ext");
  await installed.listCategory("pi-agent:pi-1", "skills", { cwd: "/data/project" });
  await installed.listCategory("pi-agent:pi-1", "prompts", { cwd: "/data/project" });
  assert.deepEqual(calls, [
    "extensions:/data/project",
    "skills:/data/project",
    "prompts:/data/project",
  ]);

  let unavailableCalls = 0;
  const unavailable = new ExtensionCenterService(
    { getAllProviders: () => [pi], getStored: () => pi },
    { listSessions: () => [] },
    catalog,
    {
      isPiAgentInstalled: async () => false,
      piAgentCatalog: {
        listExtensions: async () => {
          unavailableCalls += 1;
          return { items: [], truncated: false, errors: [] };
        },
        listSkills: async () => ({ items: [], truncated: false, errors: [] }),
        listPrompts: async () => ({ items: [], truncated: false, errors: [] }),
      },
    },
  );
  const unavailableResult = await unavailable.listCategory(
    "pi-agent:pi-1",
    "extensions",
    { cwd: "/data/project" },
  );
  assert.equal(unavailableResult.mode, "unavailable");
  assert.equal((unavailableResult.items[0] as { kind: string }).kind, "runtime-status");
  assert.equal(unavailableCalls, 0);
});

test("非 Codex 分类按来源工作区和 Provider revision 缓存并合并刷新", async () => {
  const dsh = provider({
    id: "dsh-cache",
    type: "deepseek-harness",
  }) as Extract<StoredProviderConfig, { type: "deepseek-harness" }>;
  const { catalog } = createCodexCatalog();
  let nowMs = 1_000;
  let calls = 0;
  const dshCatalog: ExtensionDeepSeekHarnessCatalog = {
    listPlugins: async () => {
      calls += 1;
      await new Promise<void>((resolve) => setImmediate(resolve));
      return {
        items: [{ kind: "deepseek-plugin", id: `plugin-${calls}`, name: "plugin" }],
        truncated: false,
        errors: [],
      };
    },
    listAgentPresets: async () => ({ items: [], truncated: false, errors: [] }),
    listSkills: async () => ({ items: [], truncated: false, errors: [] }),
  };
  const service = new ExtensionCenterService(
    { getAllProviders: () => [dsh], getStored: () => dsh },
    { listSessions: () => [] },
    catalog,
    {
      deepSeekHarnessCatalog: dshCatalog,
      now: () => nowMs,
    },
  );

  const sameQuery = () => service.listCategory(
    "deepseek-harness:dsh-cache",
    "plugins",
    { cwd: "/data/project" },
  );
  const [first, second] = await Promise.all([sameQuery(), sameQuery()]);
  assert.equal(calls, 1);
  assert.deepEqual(first, second);
  await sameQuery();
  assert.equal(calls, 1);

  await Promise.all([
    service.listCategory("deepseek-harness:dsh-cache", "plugins", {
      cwd: "/data/project",
      refresh: true,
    }),
    service.listCategory("deepseek-harness:dsh-cache", "plugins", {
      cwd: "/data/project",
      refresh: true,
    }),
  ]);
  assert.equal(calls, 2);

  await service.listCategory("deepseek-harness:dsh-cache", "plugins", {
    cwd: "/data/other",
  });
  assert.equal(calls, 3);

  dsh.updatedAt = "2026-09-12T00:00:00.000Z";
  await sameQuery();
  assert.equal(calls, 4);

  nowMs += 15_001;
  await sameQuery();
  assert.equal(calls, 5);
});

test("按 Provider 展示 Codex 与兼容来源，官方停用不影响兼容插件", async () => {
  const providers = [provider({ id: "official", type: "codex", enabled: false }), provider({ id: "compatible", type: "openai-compatible", enabled: true })];
  const fallback = createCodexCatalog(); const compatible = createCodexCatalog();
  const service = new ExtensionCenterService({ getAllProviders: () => providers, getStored: (id) => providers.find((p) => p.id === id) },
    { listSessions: () => [] }, fallback.catalog, { codexCatalogForProvider: (id) => { assert.equal(id, "compatible"); return compatible.catalog; } });
  assert.deepEqual((await service.listSources()).map((s) => [s.sourceId, s.availability]), [["codex:official", "disabled"], ["codex:compatible", "available"]]);
  const result = await service.listCategory("codex:compatible", "plugins");
  assert.equal(result.sourceId, "codex:compatible"); assert.equal(result.items.length, 1);
  await service.listCategory("codex:compatible", "plugins");
  assert.equal(compatible.calls.length, 1); assert.equal(fallback.calls.length, 0);
  await assert.rejects(service.listCategory("codex:official", "plugins"), /停用/);
});
