import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCodexCommandArgs,
  buildCodexCommandInvocation,
  CodexNotInstalledError,
  resolveCodexCommand,
} from "./codex-command.js";

const bundledCliPath = "C:\\gateway\\node_modules\\@openai\\codex\\bin\\codex.js";
const managedCliPath = "C:\\Users\\demo\\.rcodex\\gateway\\plugins\\codex\\versions\\0.169.0\\node_modules\\@openai\\codex\\bin\\codex.js";

const baseDeps = {
  nodePath: "C:\\Program Files\\nodejs\\node.exe",
  resolveManagedEntry: () => undefined,
  resolveBundledCliPath: () => {
    throw new Error("not bundled");
  },
  findSystemCodex: () => undefined,
};

test("显式配置非默认 CODEX_COMMAND 时优先使用外部指定路径", () => {
  assert.deepEqual(resolveCodexCommand("D:\\Tools\\codex.cmd", baseDeps), {
    executable: "D:\\Tools\\codex.cmd",
    argumentPrefix: [],
    displayCommand: "D:\\Tools\\codex.cmd",
    bundled: false,
    available: true,
    source: "env",
  });
});

test("已安装 Gateway 托管版 Codex 时优先解析托管目录", () => {
  const resolved = resolveCodexCommand("codex", {
    ...baseDeps,
    resolveManagedEntry: () => ({ cliPath: managedCliPath, version: "0.169.0" }),
    resolveBundledCliPath: () => bundledCliPath,
    findSystemCodex: () => "/usr/local/bin/codex",
  });
  assert.deepEqual(resolved, {
    executable: "C:\\Program Files\\nodejs\\node.exe",
    argumentPrefix: [managedCliPath],
    displayCommand: "managed @openai/codex@0.169.0",
    bundled: false,
    available: true,
    source: "managed",
    version: "0.169.0",
  });
});

test("兼容旧环境仍存在内置依赖时正常回退到 bundled", () => {
  const resolved = resolveCodexCommand(undefined, {
    ...baseDeps,
    resolveBundledCliPath: () => bundledCliPath,
  });
  assert.deepEqual(resolved, {
    executable: "C:\\Program Files\\nodejs\\node.exe",
    argumentPrefix: [bundledCliPath],
    displayCommand: "bundled @openai/codex",
    bundled: true,
    available: true,
    source: "bundled",
  });
});

test("未装托管版与内置版时自动发现并复用本机 PATH 中的 codex", () => {
  const resolved = resolveCodexCommand(undefined, {
    ...baseDeps,
    findSystemCodex: () => "/usr/local/bin/codex",
  });
  assert.deepEqual(resolved, {
    executable: "/usr/local/bin/codex",
    argumentPrefix: [],
    displayCommand: "system codex",
    bundled: false,
    available: true,
    source: "system",
  });
});

test("所有来源均未安装 Codex 时不阻断启动，返回 available=false", () => {
  const resolved = resolveCodexCommand(undefined, baseDeps);
  assert.deepEqual(resolved, {
    executable: "codex",
    argumentPrefix: [],
    displayCommand: "codex (未安装)",
    bundled: false,
    available: false,
    source: "none",
  });
});

test("Codex 参数只在命令边界前置一次", () => {
  assert.deepEqual(
    buildCodexCommandArgs([managedCliPath], ["app-server", "--listen", "ws://127.0.0.1:8899"]),
    [managedCliPath, "app-server", "--listen", "ws://127.0.0.1:8899"],
  );
  assert.deepEqual(buildCodexCommandArgs([], ["debug", "models"]), ["debug", "models"]);
});

test("Codex 调用在已安装时生成可执行参数，未安装时抛出 CodexNotInstalledError", () => {
  assert.deepEqual(
    buildCodexCommandInvocation(
      {
        codexCommand: "C:\\Program Files\\nodejs\\node.exe",
        codexCommandArgs: [managedCliPath],
        codexCommandDisplay: "managed @openai/codex@0.169.0",
        codexRuntimeAvailable: true,
      },
      ["debug", "models"],
    ),
    {
      executable: "C:\\Program Files\\nodejs\\node.exe",
      args: [managedCliPath, "debug", "models"],
      displayCommand: "managed @openai/codex@0.169.0",
    },
  );

  assert.throws(
    () =>
      buildCodexCommandInvocation(
        {
          codexCommand: "codex",
          codexCommandArgs: [],
          codexCommandDisplay: "codex (未安装)",
          codexRuntimeAvailable: false,
        },
        ["app-server"],
      ),
    (error: unknown) => error instanceof CodexNotInstalledError && error.code === "codex_not_installed",
  );
});
