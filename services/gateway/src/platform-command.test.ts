import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import test from "node:test";
import {
  spawnPlatformCommand,
  type PlatformSpawn,
} from "./platform-command.js";

test("平台命令启动统一隐藏 Windows 子进程窗口", () => {
  let captured:
    | {
        command: string;
        args: readonly string[];
        options: Record<string, unknown>;
      }
    | undefined;
  const spawn: PlatformSpawn = (command, args, options) => {
    captured = {
      command,
      args,
      options: options as Record<string, unknown>,
    };
    return {} as ChildProcess;
  };

  spawnPlatformCommand(
    "codex",
    ["app-server", "--listen", "ws://127.0.0.1:8899"],
    {
      env: {
        PATH: "C:\\Users\\alice\\AppData\\Roaming\\npm",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
    spawn,
  );

  assert.deepEqual(captured, {
    command: "codex",
    args: ["app-server", "--listen", "ws://127.0.0.1:8899"],
    options: {
      env: {
        PATH: "C:\\Users\\alice\\AppData\\Roaming\\npm",
      },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    },
  });
});

test("调用方显式设置 windowsHide 时保持原值", () => {
  let windowsHide: unknown;
  const spawn: PlatformSpawn = (_command, _args, options) => {
    windowsHide = options.windowsHide;
    return {} as ChildProcess;
  };

  spawnPlatformCommand(
    "codex.exe",
    ["app-server"],
    {
      windowsHide: false,
    },
    spawn,
  );

  assert.equal(windowsHide, false);
});
