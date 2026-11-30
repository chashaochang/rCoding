import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdir, readFile, readdir, writeFile, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ChildProcess, spawn } from "node:child_process";
import { PI_AGENT_PACKAGE_NAME, PI_AGENT_PACKAGE_SPEC, PiAgentSdkInstaller, type PiAgentSdkModule } from "./pi-agent-sdk-installer.js";
const fakeSdk = {} as PiAgentSdkModule;
async function fixture(root: string, version: string) {
  const dir = path.join(root, "node_modules", "@earendil-works", "pi-coding-agent");
  await mkdir(path.join(dir, "dist"), { recursive: true });
  await writeFile(path.join(dir, "package.json"), JSON.stringify({ name: PI_AGENT_PACKAGE_NAME, version, main: "./dist/index.js", type: "module" }));
  await writeFile(path.join(dir, "dist/index.js"), "export const installed = true;");
}
function fakeSpawn(calls: string[][], state: { latest: string; fail?: boolean }): typeof spawn {
  return ((_command: string, args: string[], options: { cwd: string }) => {
    calls.push(args);
    const child = new EventEmitter() as any;
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.kill = () => true;
    setImmediate(async () => {
      if (state.fail) { child.emit("exit", 1); return; }
      if (args[0] === "view") child.stdout.emit("data", Buffer.from(JSON.stringify(state.latest)));
      else await fixture(options.cwd, state.latest);
      child.emit("exit", 0);
    });
    return child as ChildProcess;
  }) as typeof spawn;
}
async function temporary(fn: (root: string) => Promise<void>) {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-installer-"));
  try { await fn(root); } finally { await rm(root, { recursive: true, force: true }); }
}

test("Pi 健康探测、元数据与目录浏览不检查 latest 或触发安装", async () => temporary(async root => {
  const calls: string[][] = [];
  const installer = new PiAgentSdkInstaller(root, { spawnCommand: fakeSpawn(calls, { latest: "1.4.0" }) });
  assert.equal(await installer.isInstalled(), false);
  assert.equal(await installer.loadInstalled(), undefined);
  assert.equal(await installer.findInstalledPackageDirectory(), undefined);
  assert.equal(calls.length, 0);
}));

test("Pi 首次按 latest 动态解析版本、隔离安装且并发单飞", async () => temporary(async root => {
  const calls: string[][] = [];
  const installer = new PiAgentSdkInstaller(root, { spawnCommand: fakeSpawn(calls, { latest: "9.8.7" }), loadModule: async () => fakeSdk });
  assert.deepEqual(await Promise.all([installer.load(), installer.load()]), [fakeSdk, fakeSdk]);
  assert.equal(PI_AGENT_PACKAGE_SPEC, `${PI_AGENT_PACKAGE_NAME}@latest`);
  assert.deepEqual(calls[0], ["view", PI_AGENT_PACKAGE_SPEC, "version", "--json"]);
  assert.ok(calls[1]!.includes(`${PI_AGENT_PACKAGE_NAME}@9.8.7`));
  assert.ok(calls[1]!.includes("--package-lock=false"));
  assert.equal(calls.length, 2);
  assert.equal(await installer.isInstalled(), true);
  assert.ok((await installer.findInstalledPackageDirectory())!.includes("9.8.7"));
  assert.equal(JSON.parse(await readFile(path.join(root, "current.json"), "utf8")).version, "9.8.7");
  await installer.load(); assert.equal(calls.length, 2);
}));

test("Pi latest 六小时缓存到期升级、不删除旧版本且失败不覆盖当前指针", async () => temporary(async root => {
  const calls: string[][] = []; const state = { latest: "1.4.0", fail: false };
  let now = 1_000;
  const installer = new PiAgentSdkInstaller(root, { now: () => now, spawnCommand: fakeSpawn(calls, state), loadModule: async () => fakeSdk });
  await installer.load();
  now += 6 * 60 * 60 * 1_000; state.latest = "1.5.0";
  await installer.load();
  assert.equal(JSON.parse(await readFile(path.join(root, "current.json"), "utf8")).version, "1.5.0");
  assert.deepEqual((await readdir(path.join(root, "versions"))).sort(), ["1.4.0", "1.5.0"]);
  now += 6 * 60 * 60 * 1_000; state.fail = true;
  await assert.rejects(installer.load(), /pi_agent_install_failed/);
  assert.equal(await installer.isInstalled(), true);
  assert.equal(JSON.parse(await readFile(path.join(root, "current.json"), "utf8")).version, "1.5.0");
}));

test("Pi latest 非法版本拒绝，加载失败清理 staging 且不提升指针", async () => temporary(async root => {
  const state = { latest: "../../outside" };
  const installer = new PiAgentSdkInstaller(root, { spawnCommand: fakeSpawn([], state), loadModule: async () => { throw new Error("incompatible"); } });
  await assert.rejects(installer.load(), /pi_agent_install_invalid/);
  state.latest = "2.0.0";
  await assert.rejects(installer.load(), /pi_agent_install_failed/);
  assert.equal(await installer.isInstalled(), false);
  assert.deepEqual(await readdir(path.join(root, "versions")), []);
}));
