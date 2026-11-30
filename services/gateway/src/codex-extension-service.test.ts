import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CodexExtensionBusyError,
  CodexExtensionService,
  CodexExtensionValidationError,
} from "./codex-extension-service.js";
import type {
  CodexAccountReadResponse,
  CodexPluginDetailResponse,
  CodexPluginListResponse,
  CodexPluginLocator,
  CodexSkillsListResponse,
} from "./codex-app-server-client.js";
import { CodexAppServerRequestError } from "./codex-app-server-client.js";

class FakeCodexExtensionClient {
  skillCalls = 0;
  hookCalls = 0;
  pluginCalls = 0;
  pluginCwds: Array<string[] | undefined> = [];
  installCalls = 0;
  oauthCalls = 0;
  accountType = "apiKey";
  appsError?: Error;
  skillsResponse: CodexSkillsListResponse = {
    data: [
      {
        cwd: "/data/project",
        errors: [],
        skills: [
          {
            name: "systematic-debugging",
            description: "Debug systematically",
            enabled: true,
            path: "/home/test/.codex/skills/systematic-debugging/SKILL.md",
            scope: "user",
          },
        ],
      },
    ],
  };
  pluginsResponse: CodexPluginListResponse = {
    marketplaces: [
      {
        name: "official",
        plugins: [
          {
            id: "plugin-1",
            name: "example-plugin",
            enabled: true,
            installed: false,
            installPolicy: "AVAILABLE",
            authPolicy: "ON_USE",
            source: {
              type: "local",
              path: "/home/test/.codex/plugins/example-plugin",
            },
            interface: {
              displayName: "Example Plugin",
              shortDescription: "Example description",
            },
          },
        ],
      },
    ],
  };
  notification?: (message: { method: string }) => void;
  releaseInstall?: () => void;

  onNotification(listener: (message: { method: string }) => void): () => void {
    this.notification = listener;
    return () => {
      this.notification = undefined;
    };
  }

  async listSkills(): Promise<CodexSkillsListResponse> {
    this.skillCalls += 1;
    return this.skillsResponse;
  }

  async writeSkillConfig(): Promise<void> {}

  async listPlugins(cwds?: string[]): Promise<CodexPluginListResponse> {
    this.pluginCalls += 1;
    this.pluginCwds.push(cwds);
    return this.pluginsResponse;
  }

  async readPlugin(_locator: CodexPluginLocator): Promise<CodexPluginDetailResponse> {
    return {
      plugin: {
        marketplaceName: "official",
        summary: this.pluginsResponse.marketplaces[0]?.plugins[0],
        description: "Long description",
        skills: [],
        mcpServers: ["example-mcp"],
        apps: [],
        appTemplates: [],
        hooks: [],
      },
    };
  }

  async installPlugin() {
    this.installCalls += 1;
    if (this.releaseInstall) {
      await new Promise<void>((resolve) => {
        const previous = this.releaseInstall;
        this.releaseInstall = () => {
          previous?.();
          resolve();
        };
      });
    }
    return {
      authPolicy: "ON_INSTALL" as const,
      appsNeedingAuth: [
        { id: "app-1", name: "Example App", installUrl: "https://example.com/connect" },
      ],
    };
  }

  async uninstallPlugin(): Promise<void> {}

  async listMcpServerStatuses() {
    return [
      {
        name: "example-mcp",
        authStatus: "notLoggedIn",
        tools: {},
        resources: [],
        resourceTemplates: [],
      },
    ];
  }

  async listApps() {
    if (this.appsError) throw this.appsError;
    return [
      {
        id: "app-1",
        name: "Example App",
        installUrl: "https://example.com/connect",
        isAccessible: false,
        isEnabled: true,
        pluginDisplayNames: ["Example Plugin"],
      },
    ];
  }

  async listInstalledApps() {
    if (this.appsError) throw this.appsError;
    return [
      {
        id: "app-1",
        runtimeName: "Example Runtime",
        enabled: true,
        callable: true,
      },
    ];
  }

  async readAccount(): Promise<CodexAccountReadResponse> {
    return {
      account: {
        type: this.accountType,
      },
    };
  }

  async listHooks() {
    this.hookCalls += 1;
    return {
      data: [
        {
          cwd: "/data/project",
          errors: [],
          warnings: [],
          hooks: [
            {
              key: "format-after-edit",
              eventName: "postToolUse",
              handlerType: "command",
              enabled: true,
              isManaged: false,
              source: "project",
              trustStatus: "trusted",
              timeoutSec: 15,
              displayOrder: 1,
              currentHash: "hash",
              sourcePath: "/data/project/.codex/hooks.toml",
            },
          ],
        },
      ],
    };
  }

  async refreshMcpServers(): Promise<void> {}

  async startMcpOauth() {
    this.oauthCalls += 1;
    return "https://example.com/oauth";
  }
}

test("Skill 查询按 cwd 缓存并且不向客户端暴露绝对路径", async () => {
  let now = 1_000;
  const client = new FakeCodexExtensionClient();
  const service = new CodexExtensionService(client, { now: () => now });

  const first = await service.listSkills("/data/project");
  const second = await service.listSkills("/data/project");

  assert.equal(client.skillCalls, 1);
  assert.equal(first.items[0]?.name, "systematic-debugging");
  assert.equal("path" in (first.items[0] ?? {}), false);
  assert.deepEqual(second, first);

  now += 10_001;
  await service.listSkills("/data/project");
  assert.equal(client.skillCalls, 2);
  service.dispose();
});

test("skills/changed 会立即清除 Skill 缓存", async () => {
  const client = new FakeCodexExtensionClient();
  const service = new CodexExtensionService(client);

  await service.listSkills("/data/project");
  client.notification?.({ method: "skills/changed" });
  await service.listSkills("/data/project");

  assert.equal(client.skillCalls, 2);
  service.dispose();
});

test("Skills 和 Hooks 支持绕过短缓存强制刷新", async () => {
  const client = new FakeCodexExtensionClient();
  const service = new CodexExtensionService(client);

  await service.listSkills("/data/project");
  await service.listSkills("/data/project", true);
  await service.listHooks("/data/project");
  await service.listHooks("/data/project", true);

  assert.equal(client.skillCalls, 2);
  assert.equal(client.hookCalls, 2);
  service.dispose();
});

test("resolveEnabledSkill 只解析官方列表中的已启用 Skill", async () => {
  const client = new FakeCodexExtensionClient();
  const service = new CodexExtensionService(client);

  assert.deepEqual(
    await service.resolveEnabledSkill("/data/project", "systematic-debugging"),
    {
      name: "systematic-debugging",
      path: "/home/test/.codex/skills/systematic-debugging/SKILL.md",
    },
  );
  await assert.rejects(
    service.resolveEnabledSkill("/data/project", "unknown"),
    CodexExtensionValidationError,
  );
  service.dispose();
});

test("插件操作只接受列表中存在的标识并且并发互斥", async () => {
  const client = new FakeCodexExtensionClient();
  const service = new CodexExtensionService(client);

  await assert.rejects(
    service.installPlugin("unknown"),
    CodexExtensionValidationError,
  );

  client.releaseInstall = () => {};
  const firstInstall = service.installPlugin("plugin-1");
  await new Promise((resolve) => setImmediate(resolve));
  await assert.rejects(service.installPlugin("plugin-1"), CodexExtensionBusyError);
  client.releaseInstall?.();
  const result = await firstInstall;
  assert.equal(client.installCalls, 1);
  assert.equal(result.authPolicy, "ON_INSTALL");
  assert.equal(result.appsNeedingAuth[0]?.name, "Example App");
  service.dispose();
});

test("App 列表隐藏非法 URL，MCP OAuth 校验目标和地址", async () => {
  const client = new FakeCodexExtensionClient();
  const service = new CodexExtensionService(client);

  const apps = await service.listApps();
  assert.equal(apps.items[0]?.name, "Example App");
  assert.equal(apps.items[0]?.installUrl, "https://example.com/connect");
  assert.equal(apps.items[0]?.callable, true);
  assert.equal(apps.items[0]?.runtimeName, "Example Runtime");
  assert.equal(apps.supported, true);
  assert.equal(apps.accountType, "apiKey");
  assert.equal(apps.emptyReason, undefined);
  assert.equal(await service.startMcpOauth("example-mcp"), "https://example.com/oauth");
  await assert.rejects(
    service.startMcpOauth("unknown"),
    CodexExtensionValidationError,
  );
  service.dispose();
});

test("API Key 账号没有 Apps 时返回可解释的中性空状态", async () => {
  const client = new FakeCodexExtensionClient();
  client.listApps = async () => [];
  client.listInstalledApps = async () => [];
  const service = new CodexExtensionService(client);

  const apps = await service.listApps();

  assert.equal(apps.supported, true);
  assert.equal(apps.accountType, "apiKey");
  assert.equal(apps.emptyReason, "account_has_no_apps");
  assert.deepEqual(apps.items, []);
  assert.equal("account" in apps, false);
  service.dispose();
});

test("Apps 方法不支持时与正常空列表区分", async () => {
  const client = new FakeCodexExtensionClient();
  client.appsError = new CodexAppServerRequestError("Method not found", -32601);
  const service = new CodexExtensionService(client);

  const apps = await service.listApps();

  assert.equal(apps.supported, false);
  assert.equal(apps.accountType, "apiKey");
  assert.equal(apps.emptyReason, "unsupported");
  assert.deepEqual(apps.items, []);
  service.dispose();
});

test("插件来源只暴露安全枚举而不暴露路径", async () => {
  const client = new FakeCodexExtensionClient();
  const service = new CodexExtensionService(client);

  const plugins = await service.listPlugins();

  assert.equal(plugins.items[0]?.sourceType, "local");
  assert.equal("source" in (plugins.items[0] ?? {}), false);
  assert.equal("path" in (plugins.items[0] ?? {}), false);
  service.dispose();
});

test("Hooks 列表隐藏本地路径和命令并保留运行元数据", async () => {
  const client = new FakeCodexExtensionClient();
  const service = new CodexExtensionService(client);

  const hooks = await service.listHooks("/data/project");

  assert.deepEqual(hooks.items[0], {
    id: hooks.items[0]?.id,
    name: "format-after-edit",
    eventName: "postToolUse",
    handlerType: "command",
    enabled: true,
    managed: false,
    source: "project",
    trustStatus: "trusted",
    timeoutSec: 15,
    pluginId: undefined,
    matcher: undefined,
    statusMessage: undefined,
  });
  assert.equal("sourcePath" in (hooks.items[0] ?? {}), false);
  assert.equal("command" in (hooks.items[0] ?? {}), false);
  service.dispose();
});

test("插件和 Skill 列表执行数量上限并返回截断标记", async () => {
  const client = new FakeCodexExtensionClient();
  client.skillsResponse.data[0]!.skills = Array.from({ length: 505 }, (_, index) => ({
    name: `skill-${index}`,
    description: "skill",
    enabled: true,
    path: `/skills/${index}/SKILL.md`,
    scope: "user" as const,
  }));
  client.pluginsResponse.marketplaces[0]!.plugins = Array.from(
    { length: 205 },
    (_, index) => ({
      id: `plugin-${index}`,
      name: `plugin-${index}`,
      enabled: true,
      installed: false,
      installPolicy: "AVAILABLE",
      authPolicy: "ON_USE",
    }),
  );
  const service = new CodexExtensionService(client);

  const skills = await service.listSkills("/data/project");
  const plugins = await service.listPlugins();

  assert.equal(skills.items.length, 500);
  assert.equal(skills.truncated, true);
  assert.equal(plugins.items.length, 200);
  assert.equal(plugins.truncated, true);
  service.dispose();
});

test("插件列表按工作区隔离缓存并允许强制刷新", async () => {
  const client = new FakeCodexExtensionClient();
  const service = new CodexExtensionService(client);

  await service.listPlugins(["/data/project-a"]);
  await service.listPlugins(["/data/project-a"]);
  await service.listPlugins(["/data/project-b"]);
  await service.listPlugins(["/data/project-a"], true);

  assert.equal(client.pluginCalls, 3);
  assert.deepEqual(client.pluginCwds, [
    ["/data/project-a"],
    ["/data/project-b"],
    ["/data/project-a"],
  ]);
  service.dispose();
});


test("MCP 授权必须等待同名完成通知，HTTP 返回本身不代表授权成功", async () => {
  const client = new FakeCodexExtensionClient();
  const listeners = new Set<(message: { method: string; params?: Record<string, unknown> }) => void>();
  client.onNotification = (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
  const service = new CodexExtensionService(client, { oauthCompletionTimeoutMs: 100 });
  const emit = (name: string, success: boolean) => { for (const listener of listeners) listener({ method: "mcpServer/oauthLogin/completed", params: { name, success } }); };
  let completed = false;
  const pending = service.completeMcpOauthCallback("figma", async () => { emit("other", true); }).then(() => { completed = true; });
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(completed, false);
  emit("figma", true);
  await pending;
  assert.equal(listeners.size, 1);
  await assert.rejects(service.completeMcpOauthCallback("figma", async () => { emit("figma", false); }), /授权未完成/);
  await assert.rejects(service.completeMcpOauthCallback("figma", async () => { throw new Error("forward failed"); }), /forward failed/);
  assert.equal(listeners.size, 1);
  service.dispose();
  assert.equal(listeners.size, 0);
});

test("MCP 授权完成确认有时间边界并释放监听", async () => {
  const client = new FakeCodexExtensionClient();
  const service = new CodexExtensionService(client, { oauthCompletionTimeoutMs: 5 });
  await assert.rejects(service.completeMcpOauthCallback("figma", async () => {}), /确认超时/);
  service.dispose();
});
