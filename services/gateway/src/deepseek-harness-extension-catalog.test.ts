import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DeepSeekHarnessExtensionCatalog,
  DeepSeekHarnessExtensionCatalogError,
} from "./deepseek-harness-extension-catalog.js";
import type { DeepSeekHarnessProviderConfig } from "./provider-config.js";

function provider(
  input: Partial<DeepSeekHarnessProviderConfig> = {},
): DeepSeekHarnessProviderConfig {
  return {
    id: "dsh-1",
    type: "deepseek-harness",
    displayName: "DeepSeek Harness",
    baseUrl: "http://127.0.0.1:3080",
    models: [],
    modelsSource: "manual",
    updatedAt: "2026-09-11T00:00:00.000Z",
    order: 0,
    enabled: true,
    command: "dsh",
    defaultModel: "",
    ...input,
  };
}

function runtime() {
  return {
    listAgentPresets: async () => ({
      presets: [{
        id: "cordis",
        name: "创造模式",
        description: "创建和完善项目",
        trust: "system" as const,
        isDefault: false,
        broken: "不向扩展中心公开",
      }],
      authorable: true,
    }),
    listSkills: async () => ({
      skills: [{
        name: "systematic-debugging",
        description: "系统化定位问题",
        modelInvocable: true,
        instructions: "不应返回的完整 Skill 指令",
        path: "/secret/SKILL.md",
      }],
    }),
  };
}

test("从受限 Harness 启动清单读取已加载插件", async () => {
  const calls: string[] = [];
  const catalog = new DeepSeekHarnessExtensionCatalog(runtime(), {
    fetch: (async (input) => {
      calls.push(String(input));
      return new Response(`<!doctype html><script>
        globalThis["__DSH_BOOT__"] = {"rev":"boot-rev","entries":[
          {"id":"@deepseek-ai/dsh-client-ui-skill","rev":"abc123","url":"/private.js"},
          {"id":"@deepseek-ai/dsh-client-ui-tool","rev":"def456","inject":["secret"]}
        ]}
      </script>`);
    }) as typeof fetch,
  });

  const result = await catalog.listPlugins(provider());

  assert.deepEqual(calls, ["http://127.0.0.1:3080/"]);
  assert.deepEqual(result, {
    items: [
      {
        kind: "deepseek-plugin",
        id: "@deepseek-ai/dsh-client-ui-skill",
        name: "@deepseek-ai/dsh-client-ui-skill",
        enabled: true,
        revision: "abc123",
        scope: "deployment",
      },
      {
        kind: "deepseek-plugin",
        id: "@deepseek-ai/dsh-client-ui-tool",
        name: "@deepseek-ai/dsh-client-ui-tool",
        enabled: true,
        revision: "def456",
        scope: "deployment",
      },
    ],
    truncated: false,
    errors: [],
  });
  assert.equal(JSON.stringify(result).includes("private.js"), false);
  assert.equal(JSON.stringify(result).includes("secret"), false);
});

test("Harness 插件清单拒绝不安全地址、超大页面和无效启动 JSON", async () => {
  let calls = 0;
  const invalidUrlCatalog = new DeepSeekHarnessExtensionCatalog(runtime(), {
    fetch: (async () => {
      calls += 1;
      return new Response("");
    }) as typeof fetch,
  });
  await assert.rejects(
    invalidUrlCatalog.listPlugins(provider({ baseUrl: "file:///tmp/dsh" })),
    DeepSeekHarnessExtensionCatalogError,
  );
  assert.equal(calls, 0);

  const oversizedCatalog = new DeepSeekHarnessExtensionCatalog(runtime(), {
    fetch: (async () => new Response("x", {
      headers: { "content-length": String(2 * 1024 * 1024 + 1) },
    })) as typeof fetch,
  });
  await assert.rejects(
    oversizedCatalog.listPlugins(provider()),
    /页面超过读取上限/,
  );

  const invalidJsonCatalog = new DeepSeekHarnessExtensionCatalog(runtime(), {
    fetch: (async () => new Response(
      '<script>globalThis["__DSH_BOOT__"] = {invalid}</script>',
    )) as typeof fetch,
  });
  await assert.rejects(
    invalidJsonCatalog.listPlugins(provider()),
    /插件清单格式无效/,
  );
});

test("Agent 模式和 Skill 只返回公开摘要", async () => {
  const catalog = new DeepSeekHarnessExtensionCatalog(runtime());

  assert.deepEqual(await catalog.listAgentPresets(provider()), {
    items: [{
      kind: "deepseek-agent-preset",
      id: "cordis",
      name: "创造模式",
      description: "创建和完善项目",
      isDefault: false,
      authorable: true,
    }],
    truncated: false,
    errors: [],
  });
  assert.deepEqual(await catalog.listSkills(provider(), "harness-session-1"), {
    items: [{
      kind: "deepseek-skill",
      id: "systematic-debugging",
      name: "systematic-debugging",
      description: "系统化定位问题",
      modelInvocable: true,
    }],
    truncated: false,
    errors: [],
  });
});
