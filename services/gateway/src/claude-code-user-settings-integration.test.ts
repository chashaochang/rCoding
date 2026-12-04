import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { spawn, type ChildProcess } from "node:child_process";
import { createRequire } from "node:module";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { ClaudeCodeExtensionCatalog } from "./claude-code-extension-catalog.js";
import { ClaudeCodeRuntimeClient } from "./claude-code-runtime-client.js";
import { loadGatewayConfig } from "./config.js";

interface CapturedRequest {
  target: "user-settings" | "provider";
  apiKey: string;
  authorization: string;
}

async function listen(
  target: CapturedRequest["target"],
  captured: CapturedRequest[],
): Promise<{ url: string; close: () => Promise<void> }> {
  const server = http.createServer((request, response) => {
    if (request.method === "POST") {
      captured.push({
        target,
        apiKey: String(request.headers["x-api-key"] ?? ""),
        authorization: String(request.headers.authorization ?? ""),
      });
    }
    // 完整本地流让 CLI 正常收尾；不触发远端模型，也不依赖错误重试或中断时机。
    response.writeHead(200, { "content-type": "text/event-stream" });
    const events = [
      { type: "message_start", message: { id: "msg_test", type: "message", role: "assistant", model: "claude-sonnet-4-6", content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 0 } } },
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "ok" } },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 1 } },
      { type: "message_stop" },
    ];
    response.end(events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

async function waitFor(check: () => boolean, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

test("Claude 加载用户级扩展，Provider 凭据不被覆盖且不进入 argv", { timeout: 40_000 }, async (t) => {
  // 只在当前平台确实缺少 CLI 可执行文件时跳过；协议、配置或超时错误必须使测试失败。
  const require = createRequire(import.meta.url);
  try {
    require.resolve(`@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/claude${process.platform === "win32" ? ".exe" : ""}`);
  } catch {
    t.skip("当前平台未安装 Claude SDK 可执行文件");
    return;
  }
  const children: ChildProcess[] = [];
  const exits: Promise<void>[] = [];
  const argv: string[][] = [];
  const captured: CapturedRequest[] = [];
  const userEndpoint = await listen("user-settings", captured);
  const providerEndpoint = await listen("provider", captured);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-claude-user-settings-"));
  t.after(async () => {
    // close()/interrupt() 只发起退出；等真正的 child close 后再删临时 home，避免 ENOTEMPTY。
    for (const child of children) {
      if (child.exitCode === null && child.signalCode === null) child.kill();
    }
    await Promise.all(exits);
    await userEndpoint.close();
    await providerEndpoint.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  const home = path.join(root, "home");
  const workspace = path.join(root, "workspace");
  await fs.mkdir(path.join(home, "skills", "user-skill"), { recursive: true });
  await fs.mkdir(path.join(home, "agents"), { recursive: true });
  await fs.mkdir(path.join(workspace, ".claude", "skills", "project-skill"), { recursive: true });
  await fs.writeFile(
    path.join(home, "skills", "user-skill", "SKILL.md"),
    "---\nname: user-skill\ndescription: user level skill\n---\nbody\n",
  );
  await fs.writeFile(
    path.join(workspace, ".claude", "skills", "project-skill", "SKILL.md"),
    "---\nname: project-skill\ndescription: project level skill\n---\nbody\n",
  );
  await fs.writeFile(
    path.join(home, "agents", "user-agent.md"),
    "---\nname: user-agent\ndescription: user level agent\n---\nbody\n",
  );
  // 模拟用户本机已有的另一套 Provider 配置：地址、Bearer Token 与密钥脚本都应被 Gateway 覆盖。
  await fs.writeFile(path.join(home, "settings.json"), JSON.stringify({
    env: { ANTHROPIC_BASE_URL: userEndpoint.url, ANTHROPIC_AUTH_TOKEN: "user-token" },
    apiKeyHelper: "echo user-helper-key",
  }));

  const runtime = {
    enabled: true,
    command: "claude",
    homePath: home,
    baseUrl: providerEndpoint.url,
    apiKey: "provider-key",
    defaultModel: "",
    models: [],
    permissionMode: "default" as const,
    autoApprove: false,
  };
  const client = new ClaudeCodeRuntimeClient(loadGatewayConfig({}), (input) => query({
    ...input,
    options: {
      ...input.options,
      spawnClaudeCodeProcess: (options) => {
        argv.push(options.args);
        const child = spawn(options.command, options.args, {
          cwd: options.cwd, env: options.env, signal: options.signal,
          stdio: ["pipe", "pipe", "pipe"], windowsHide: true,
        });
        child.stderr.resume();
        children.push(child);
        exits.push(new Promise<void>((resolve) => child.once("close", () => resolve())));
        return child;
      },
    },
  }), () => runtime);
  const catalog = new ClaudeCodeExtensionCatalog(client);

  const skills = await catalog.list(runtime, "rev", workspace, "skills");
  const scopes = new Map(skills.items.map((item) => [item.name, item.scope]));
  assert.equal(scopes.get("user-skill"), "global");
  assert.equal(scopes.get("project-skill"), "workspace");
  const agents = await catalog.list(runtime, "rev", workspace, "agents");
  assert.ok(agents.items.some((item) => item.name === "user-agent"));

  let finished = false;
  client.onEvent((event) => { if (event.type === "finished") finished = true; });
  await client.startTurn({ sessionId: "integration", workspacePath: workspace, prompt: "hi" });
  await waitFor(() => finished, 20_000);
  assert.ok(finished, "Claude 轮次没有正常收尾");

  assert.ok(captured.length > 0, "Claude CLI 没有发出模型请求");
  for (const request of captured) {
    assert.equal(request.target, "provider");
    assert.equal(request.apiKey, "provider-key");
    assert.equal(request.authorization, "");
  }
  assert.ok(argv.length >= 2);
  assert.ok(!JSON.stringify(argv).includes(runtime.apiKey), "Provider 密钥不能出现在 SDK 进程参数中");
});
