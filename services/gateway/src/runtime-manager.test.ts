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
  CodexRuntimeInstaller,
  parseCliVersionOutput,
} from "./codex-runtime-installer.js";
import { ClaudeRuntimeInstaller } from "./claude-runtime-installer.js";
import { AntigravityRuntimeInstaller } from "./antigravity-runtime-installer.js";
import { DevecoCodeRuntimeInstaller } from "./deveco-code-runtime-installer.js";
import { handleRuntimeManagerRoute } from "./runtime-manager-route.js";
import { resolveCodexCommand } from "./codex-command.js";
import type { PiAgentSdkInstaller } from "./pi-agent-sdk-installer.js";

function createNpmMock(latestVersion: string, pkgScope: "@openai" | "@anthropic-ai", pkgName: string) {
  return ((_cmd: string, args: readonly string[], options: { cwd?: string }) => {
    const child = new EventEmitter() as unknown as ChildProcess;
    child.stdout = new EventEmitter() as never;
    child.stderr = new EventEmitter() as never;
    child.kill = () => true;

    setImmediate(() => {
      if (args[0] === "view") {
        child.stdout!.emit("data", Buffer.from(JSON.stringify(latestVersion)));
        child.emit("exit", 0);
        return;
      }
      const spec = args.at(-1) ?? "";
      const version = spec.split("@").at(-1) || latestVersion;
      const pkgDir = path.join(options.cwd!, "node_modules", pkgScope, pkgName);
      if (pkgScope === "@openai") {
        fs.mkdirSync(path.join(pkgDir, "bin"), { recursive: true });
        fs.writeFileSync(
          path.join(pkgDir, "package.json"),
          JSON.stringify({ name: "@openai/codex", version, bin: { codex: "bin/codex.js" } }),
        );
        fs.writeFileSync(path.join(pkgDir, "bin", "codex.js"), "#!/usr/bin/env node\n");
      } else {
        fs.mkdirSync(pkgDir, { recursive: true });
        fs.writeFileSync(
          path.join(pkgDir, "package.json"),
          JSON.stringify({ name: "@anthropic-ai/claude-agent-sdk", version, main: "index.mjs" }),
        );
        fs.writeFileSync(path.join(pkgDir, "index.mjs"), "export function query() { return { ok: true }; }\n");
      }
      child.emit("exit", 0);
    });
    return child;
  }) as unknown as typeof spawn;
}

test("parseCliVersionOutput 正确提取各类 CLI 版本号", () => {
  assert.equal(parseCliVersionOutput("codex-cli 0.169.0\n"), "0.169.0");
  assert.equal(parseCliVersionOutput("Antigravity CLI v1.2.3-beta.1"), "1.2.3-beta.1");
  assert.equal(parseCliVersionOutput("no version here"), undefined);
});

test("CodexRuntimeInstaller 支持检查最新版本并原子更新到最新版", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "rcoding-codex-update-"));

  t.after(async () => { await rm(dir, { recursive: true, force: true }); });

  const installer = new CodexRuntimeInstaller(dir, {
    spawnCommand: createNpmMock("0.175.0", "@openai", "codex"),
  });

  const first = await installer.ensureInstalled("0.169.0");
  assert.equal(first.version, "0.169.0");

  const latest = await installer.checkLatestVersion(true);
  assert.equal(latest, "0.175.0");

  const updated = await installer.updateToLatest();
  assert.equal(updated.version, "0.175.0");
  assert.equal(installer.findInstalledSync()?.version, "0.175.0");
});

test("ClaudeRuntimeInstaller 支持按需安装、动态加载 query、更新与卸载", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "rcoding-claude-runtime-"));

  t.after(async () => { await rm(dir, { recursive: true, force: true }); });

  const installer = new ClaudeRuntimeInstaller(dir, {
    spawnCommand: createNpmMock("0.3.320", "@anthropic-ai", "claude-agent-sdk"),
  });

  const installed = await installer.ensureInstalled("0.3.311");
  assert.equal(installed.version, "0.3.311");
  const queryFn = await installer.loadQuery();
  assert.equal(typeof queryFn, "function");

  const updated = await installer.updateToLatest();
  assert.equal(updated.version, "0.3.320");

  assert.equal(await installer.remove(), true);
});

test("AntigravityRuntimeInstaller 支持版本探测、官方安装与 agy update", async () => {
  const calls: Array<{ cmd: string; args: readonly string[] }> = [];
  let installed = false;
  let version = "1.0.0";

  const fakeBinDir = await mkdtemp(path.join(os.tmpdir(), "rcoding-agy-bin-"));

  const agyName = process.platform === "win32" ? "agy.exe" : "agy";
  const agyPath = path.join(fakeBinDir, agyName);

  const spawnCommand = ((cmd: string, args: readonly string[]) => {
    calls.push({ cmd, args });
    const child = new EventEmitter() as unknown as ChildProcess;
    child.stdout = new EventEmitter() as never;
    child.stderr = new EventEmitter() as never;
    child.kill = () => true;
    setImmediate(() => {
      if (!installed) {
        fs.writeFileSync(agyPath, "stub", { mode: 0o755 });
        installed = true;
      } else if (args[0] === "update") {
        version = "1.1.0";
      }
      child.emit("exit", 0);
    });
    return child;
  }) as unknown as typeof spawn;

  try {
    const installer = new AntigravityRuntimeInstaller({
      spawnCommand,
      env: { PATH: fakeBinDir, HOME: fakeBinDir, USERPROFILE: fakeBinDir },

      probeVersion: async () => version,
    });

    const before = await installer.getStatus();
    assert.equal(before.installed, false);

    const afterInstall = await installer.install();
    assert.equal(afterInstall.installed, true);
    assert.equal(afterInstall.version, "1.0.0");

    const afterUpdate = await installer.update();
    assert.equal(afterUpdate.version, "1.1.0");
    assert.equal(calls.at(-1)?.args[0], "update");
  } finally {
    await rm(fakeBinDir, { recursive: true, force: true });
  }
});

test("handleRuntimeManagerRoute 统一返回 5 个运行时并支持 Codex 更新热刷新", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "rcoding-runtime-route-"));

  t.after(async () => { await rm(root, { recursive: true, force: true }); });

  const codexDir = path.join(root, "codex");
  const claudeDir = path.join(root, "claude");
  const piDir = path.join(root, "pi");
  const codexInstaller = new CodexRuntimeInstaller(codexDir, {
    spawnCommand: createNpmMock("0.175.0", "@openai", "codex"),
  });
  const claudeInstaller = new ClaudeRuntimeInstaller(claudeDir, {
    spawnCommand: createNpmMock("0.3.320", "@anthropic-ai", "claude-agent-sdk"),
  });
  const agyInstaller = new AntigravityRuntimeInstaller({
    env: { PATH: "", HOME: root, USERPROFILE: root },
  });
  // DevEco Code 仅探测不安装；版本探测用桩避免真实执行 CLI。
  const devecoInstaller = new DevecoCodeRuntimeInstaller({
    env: { PATH: "", HOME: root, USERPROFILE: root },

    probeVersion: async () => "0.2.7",
  });
  const piInstaller = {
    isInstalled: async () => false,
    load: async () => ({}),
  } as unknown as PiAgentSdkInstaller;

  let stopped = 0;
  let refreshed = 0;
  const resolveCodex = () => resolveCodexCommand(undefined, {
    codexRuntimeDir: codexDir,
    resolveBundledCliPath: () => { throw new Error("not bundled"); },
    findSystemCodex: () => undefined,
  });

  const call = async (method: string, pathname: string, query = "") => {
    let statusCode = 0;
    let payload: any;
    await handleRuntimeManagerRoute(
      {} as http.IncomingMessage,
      {} as http.ServerResponse,
      method,
      pathname,
      new URLSearchParams(query),
      {
        codexInstaller,
        claudeInstaller,
        piInstaller,
        piRuntimeDir: piDir,
        antigravityInstaller: agyInstaller,
        devecoCodeInstaller: devecoInstaller,
        resolveCodexCommand: resolveCodex,
        refreshCodexConfig: () => { refreshed += 1; return resolveCodex(); },
        stopCodexRuntimes: async () => { stopped += 1; },
        readJsonBody: async () => ({}),
        writeJson: (_res, code, data) => { statusCode = code; payload = data; },
      },
    );
    return { statusCode, payload };
  };

  const list = await call("GET", "/runtimes");
  assert.equal(list.statusCode, 200);
  assert.deepEqual(list.payload.runtimes.map((item: any) => item.id), ["codex", "claude-code", "pi-agent", "antigravity", "deveco-code"]);
  const devecoItem = list.payload.runtimes.find((item: any) => item.id === "deveco-code");
  assert.equal(devecoItem.canInstall, false);
  assert.equal(devecoItem.canUpdate, false);
  assert.equal(devecoItem.canRemove, false);

  // DevEco Code 随 HAP 分发，Gateway 内显式拒绝安装与更新。
  const devecoInstall = await call("POST", "/runtimes/deveco-code/install");
  assert.equal(devecoInstall.statusCode, 400);
  assert.equal(devecoInstall.payload.error, "deveco_code_install_unsupported");
  const devecoUpdate = await call("POST", "/runtimes/deveco-code/update");
  assert.equal(devecoUpdate.statusCode, 400);
  assert.equal(devecoUpdate.payload.error, "deveco_code_install_unsupported");

  await codexInstaller.ensureInstalled("0.169.0");
  const checked = await call("GET", "/runtimes/codex", "checkUpdate=1");
  assert.equal(checked.payload.runtime.version, "0.169.0");
  assert.equal(checked.payload.runtime.latestVersion, "0.175.0");

  const updated = await call("POST", "/runtimes/codex/update");
  assert.equal(updated.statusCode, 200);
  assert.equal(updated.payload.runtime.version, "0.175.0");
  assert.equal(stopped, 1);
  assert.equal(refreshed, 1);
});
