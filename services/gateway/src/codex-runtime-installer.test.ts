import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type http from "node:http";
import type { ChildProcess, spawn } from "node:child_process";
import {
  CODEX_RECOMMENDED_VERSION,
  CodexRuntimeInstaller,
  findManagedCodexCliEntrySync,
} from "./codex-runtime-installer.js";
import { handleCodexRuntimeRoute } from "./codex-runtime-route.js";
import { resolveCodexCommand } from "./codex-command.js";

function createFakeNpmSpawn(version = CODEX_RECOMMENDED_VERSION) {
  let spawnCount = 0;
  const fakeSpawn = ((_cmd: string, _args: readonly string[], options: { cwd?: string }) => {
    spawnCount += 1;
    const child = new EventEmitter() as unknown as ChildProcess;
    child.stdout = new EventEmitter() as never;
    child.stderr = new EventEmitter() as never;
    child.kill = () => true;

    setImmediate(() => {
      const cwd = options.cwd!;
      const pkgDir = path.join(cwd, "node_modules", "@openai", "codex");
      const binDir = path.join(pkgDir, "bin");
      fs.mkdirSync(binDir, { recursive: true });
      fs.writeFileSync(
        path.join(pkgDir, "package.json"),
        JSON.stringify({ name: "@openai/codex", version, bin: { codex: "bin/codex.js" } }),
      );
      fs.writeFileSync(path.join(binDir, "codex.js"), "#!/usr/bin/env node\nconsole.log('ok');\n");
      child.emit("exit", 0);
    });
    return child;
  }) as unknown as typeof spawn;

  return { fakeSpawn, getSpawnCount: () => spawnCount };
}

test("CodexRuntimeInstaller 支持单飞按需安装、原子切换与卸载清理", async (t) => {
  const runtimeDir = await mkdtemp(path.join(os.tmpdir(), "rcoding-codex-installer-"));

  t.after(async () => { await rm(runtimeDir, { recursive: true, force: true }); });

  const { fakeSpawn, getSpawnCount } = createFakeNpmSpawn("0.169.0");
  const installer = new CodexRuntimeInstaller(runtimeDir, { spawnCommand: fakeSpawn });

  assert.equal(await installer.isInstalled(), false);
  assert.equal(findManagedCodexCliEntrySync(runtimeDir), undefined);

  // 并发调用应共享同一次安装任务（单飞锁）。
  const [first, second] = await Promise.all([
    installer.ensureInstalled("0.169.0"),
    installer.ensureInstalled("0.169.0"),
  ]);
  assert.equal(getSpawnCount(), 1);
  assert.equal(first.version, "0.169.0");
  assert.equal(first.cliPath, second.cliPath);
  assert.equal(await installer.isInstalled(), true);
  assert.equal(fs.existsSync(first.cliPath), true);

  // 卸载后目录清空且恢复未安装状态。
  assert.equal(await installer.remove(), true);
  assert.equal(await installer.isInstalled(), false);
  assert.equal(findManagedCodexCliEntrySync(runtimeDir), undefined);
});

test("handleCodexRuntimeRoute 支持查询、一键安装热生效与卸载停止进程", async (t) => {
  const runtimeDir = await mkdtemp(path.join(os.tmpdir(), "rcoding-codex-route-"));

  t.after(async () => { await rm(runtimeDir, { recursive: true, force: true }); });

  const { fakeSpawn } = createFakeNpmSpawn("0.169.0");
  const installer = new CodexRuntimeInstaller(runtimeDir, { spawnCommand: fakeSpawn });
  let stopCount = 0;
  let refreshCount = 0;

  const resolveCurrent = () =>
    resolveCodexCommand(undefined, {
      codexRuntimeDir: runtimeDir,
      resolveBundledCliPath: () => { throw new Error("not bundled"); },
      findSystemCodex: () => undefined,
    });

  const invoke = async (method: string, pathname: string, body: unknown = {}) => {
    let statusCode = 0;
    let payload: any;
    const handled = await handleCodexRuntimeRoute(
      {} as http.IncomingMessage,
      {} as http.ServerResponse,
      method,
      pathname,
      {
        installer,
        resolveCurrentCommand: resolveCurrent,
        refreshRuntimeConfig: () => {
          refreshCount += 1;
          return resolveCurrent();
        },
        stopCodexRuntimes: async () => { stopCount += 1; },
        readJsonBody: async () => body,
        writeJson: (_res, code, data) => {
          statusCode = code;
          payload = data;
        },
      },
    );
    return { handled, statusCode, payload };
  };

  // 1. 初始未安装
  const initial = await invoke("GET", "/runtimes/codex");
  assert.equal(initial.handled, true);
  assert.equal(initial.statusCode, 200);
  assert.equal(initial.payload.runtime.installed, false);
  assert.equal(initial.payload.runtime.source, "none");

  // 2. 一键安装并触发热刷新
  const installed = await invoke("POST", "/runtimes/codex/install");
  assert.equal(installed.statusCode, 200);
  assert.equal(installed.payload.ok, true);
  assert.equal(installed.payload.runtime.installed, true);
  assert.equal(installed.payload.runtime.source, "managed");
  assert.equal(installed.payload.runtime.version, "0.169.0");
  assert.equal(refreshCount, 1);

  // 3. 卸载时先停止活跃进程并刷新配置
  const removed = await invoke("DELETE", "/runtimes/codex");
  assert.equal(removed.statusCode, 200);
  assert.equal(removed.payload.runtime.installed, false);
  assert.equal(stopCount, 1);
  assert.equal(refreshCount, 2);
});
