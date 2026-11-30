import assert from "node:assert/strict";
import { test } from "node:test";
import type { ClaudeCodeRuntimeConfig } from "./claude-code-config.js";
import { ClaudeCodeExtensionCatalog } from "./claude-code-extension-catalog.js";
import type { ClaudeExtensionSnapshot } from "./claude-code-runtime-client.js";

const runtime: ClaudeCodeRuntimeConfig = {
  enabled: true,
  command: "claude",
  homePath: "/tmp/claude-home",
  defaultModel: "",
  models: [],
  permissionMode: "default",
  autoApprove: false,
};

const snapshot: ClaudeExtensionSnapshot = {
  commands: [
    { name: "compact", description: "Compact the conversation", argumentHint: "", builtin: true },
    { name: "u-skill", description: "user skill (user)", argumentHint: "" },
    { name: "p-skill", description: "project skill (project)", argumentHint: "" },
    { name: "deploy", description: "Deploy app (acme-tools)", argumentHint: "<env>" },
    { name: "bare", description: "no origin suffix", argumentHint: "" },
  ],
  agents: [
    { name: "Explore", description: "Fast search", model: "inherit" },
    { name: "u-agent", description: "user agent", model: "sonnet" },
  ],
  mcpServers: [
    { name: "github", status: "connected", source: "user", tools: [{ name: "a" }, { name: "b" }] },
    { name: "broken", status: "failed", scope: "project", error: "spawn ENOENT" },
    { name: "plugin-mcp", status: "needs-auth", source: "plugin" },
  ],
};

function createCatalog(now = () => 0) {
  const calls: string[] = [];
  const catalog = new ClaudeCodeExtensionCatalog({
    inspectExtensions: async (_runtime, cwd) => {
      calls.push(cwd);
      return snapshot;
    },
  }, now);
  return { catalog, calls };
}

test("Claude Skills 过滤内置命令并按描述后缀识别来源", async () => {
  const { catalog } = createCatalog();
  const list = await catalog.list(runtime, "rev", "/ws", "skills");
  assert.deepEqual(
    list.items.map((item) => [item.name, item.scope, item.description, item.pluginName]),
    [
      ["u-skill", "global", "user skill", undefined],
      ["p-skill", "workspace", "project skill", undefined],
      ["deploy", "package", "Deploy app", "acme-tools"],
      ["bare", undefined, "no origin suffix", undefined],
    ],
  );
  assert.equal(list.items[0]?.displayName, "/u-skill");
  assert.equal(list.truncated, false);
});

test("Claude Agents 自定义项排在内置项前面并标注模型", async () => {
  const { catalog } = createCatalog();
  const list = await catalog.list(runtime, "rev", "/ws", "agents");
  assert.deepEqual(
    list.items.map((item) => [item.name, item.scope, item.isDefault, item.model]),
    [
      ["u-agent", undefined, undefined, "sonnet"],
      ["Explore", "builtin", true, undefined],
    ],
  );
});

test("Claude MCP 映射连接状态、来源与失败原因", async () => {
  const { catalog } = createCatalog();
  const list = await catalog.list(runtime, "rev", "/ws", "mcp");
  assert.deepEqual(
    list.items.map((item) => [item.name, item.scope, item.status, item.description]),
    [
      ["github", "global", "connected", "2 个工具"],
      ["broken", "workspace", "failed", "spawn ENOENT"],
      ["plugin-mcp", "package", "needs-auth", undefined],
    ],
  );
});

test("Claude 扩展目录三个分类共用一次探测，刷新与过期后重新读取", async () => {
  let now = 0;
  const { catalog, calls } = createCatalog(() => now);
  await Promise.all([
    catalog.list(runtime, "rev", "/ws", "skills"),
    catalog.list(runtime, "rev", "/ws", "agents"),
    catalog.list(runtime, "rev", "/ws", "mcp"),
  ]);
  assert.deepEqual(calls, ["/ws"]);

  await catalog.list(runtime, "rev", "/ws", "skills", true);
  assert.equal(calls.length, 2);
  // 不同工作区与 Provider 修订号分开缓存。
  await catalog.list(runtime, "rev", "/other", "skills");
  await catalog.list(runtime, "rev-2", "/ws", "skills");
  assert.equal(calls.length, 4);

  now = 31_000;
  await catalog.list(runtime, "rev", "/ws", "skills");
  assert.equal(calls.length, 5);
});

test("Claude 扩展探测失败不缓存，下次请求重新读取", async () => {
  let attempts = 0;
  const catalog = new ClaudeCodeExtensionCatalog({
    inspectExtensions: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("claude_extensions_timeout");
      return snapshot;
    },
  });
  await assert.rejects(catalog.list(runtime, "rev", "/ws", "skills"), /claude_extensions_timeout/);
  const list = await catalog.list(runtime, "rev", "/ws", "skills");
  assert.equal(list.items.length, 4);
  assert.equal(attempts, 2);
});

test("Claude 跨分类强制刷新与普通读取共用在途探测", async () => {
  let calls = 0;
  let finish!: (value: ClaudeExtensionSnapshot) => void;
  const pending = new Promise<ClaudeExtensionSnapshot>((resolve) => { finish = resolve; });
  const catalog = new ClaudeCodeExtensionCatalog({
    inspectExtensions: async () => { calls += 1; return pending; },
  });
  const requests = [
    catalog.list(runtime, "rev", "/ws", "skills", true),
    catalog.list(runtime, "rev", "/ws", "agents", true),
    catalog.list(runtime, "rev", "/ws", "mcp", true),
    catalog.list(runtime, "rev", "/ws", "skills"),
  ];
  await new Promise((resolve) => setImmediate(resolve));
  finish(snapshot);
  await Promise.all(requests);
  assert.equal(calls, 1);
});

test("Claude 探测最多两个并发，队列有界且失败后释放名额", async () => {
  const releases: Array<() => void> = [];
  let active = 0;
  let peak = 0;
  let attempts = 0;
  const catalog = new ClaudeCodeExtensionCatalog({
    inspectExtensions: async () => {
      const attempt = ++attempts;
      peak = Math.max(peak, ++active);
      await new Promise<void>((resolve) => { releases.push(resolve); });
      active -= 1;
      if (attempt === 1) throw new Error("probe failed");
      return snapshot;
    },
  });
  const requests = Array.from({ length: 16 }, (_, index) =>
    catalog.list(runtime, "rev", `/ws/${index}`, "skills").catch((error: Error) => error),
  );
  const excess = catalog.list(runtime, "rev", "/overflow", "skills").catch((error: Error) => error);
  // 逐批释放，旧实现也能结束；断言可同时捕获未限流与未限制队列的问题。
  for (let index = 0; index < 18; index += 1) {
    await new Promise((resolve) => setImmediate(resolve));
    for (const release of releases.splice(0)) release();
  }
  await Promise.all(requests);
  const overloaded = await excess;
  assert.ok(overloaded instanceof Error);
  assert.match(overloaded.message, /繁忙/);
  assert.equal(peak, 2);
  const retry = catalog.list(runtime, "rev", "/ws/0", "skills");
  await new Promise((resolve) => setImmediate(resolve));
  for (const release of releases.splice(0)) release();
  assert.equal((await retry).items.length, 4);
});

test("Claude 探测成功后开始缓存计时，且只保存有界目录", async () => {
  let now = 0;
  let calls = 0;
  const large: ClaudeExtensionSnapshot = {
    commands: Array.from({ length: 700 }, (_, i) => ({ name: `s-${i}`, description: "x".repeat(2000), argumentHint: "" })),
    agents: Array.from({ length: 700 }, (_, i) => ({ name: `a-${i}`, description: "x".repeat(2000) })),
    mcpServers: Array.from({ length: 700 }, (_, i) => ({ name: `m-${i}`, status: "connected" })),
  };
  const catalog = new ClaudeCodeExtensionCatalog({
    inspectExtensions: async () => { calls += 1; now += 8000; return large; },
  }, () => now);
  const skills = await catalog.list(runtime, "rev", "/ws", "skills");
  for (const category of ["skills", "agents", "mcp"] as const) {
    const result = await catalog.list(runtime, "rev", "/ws", category);
    assert.equal(result.items.length, 500);
    assert.equal(result.truncated, true);
    assert.ok(result.items.every((item) => (item.description?.length ?? 0) <= 800));
  }
  large.commands[0]!.name = "mutated-after-probe";
  now = 31_000;
  const cached = await catalog.list(runtime, "rev", "/ws", "skills");
  assert.equal(calls, 1);
  assert.equal(cached.items[0]?.name, skills.items[0]?.name);
  assert.equal(cached.items[0]?.name, "s-0");
  now = 39_000;
  await catalog.list(runtime, "rev", "/ws", "skills");
  assert.equal(calls, 2);
});
