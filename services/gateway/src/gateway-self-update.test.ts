import assert from "node:assert/strict";
import test from "node:test";
import {
  assertExactGatewayVersion,
  installGatewayVersion,
  runUpdateCommand,
  resolveGatewayNpmPrefix,
  updateGatewayService,
} from "./gateway-self-update.js";

test("assertExactGatewayVersion 只接受精确语义版本", () => {
  assert.equal(assertExactGatewayVersion("1.4.10"), "1.4.10");
  assert.equal(assertExactGatewayVersion("2.0.0-beta.1"), "2.0.0-beta.1");
  for (const value of ["latest", "^1.4.10", "1.4", "v1.4.10", "1.4.10;whoami", "https://example.test/pkg.tgz"]) {
    assert.throws(() => assertExactGatewayVersion(value), /exact semantic version/);
  }
});

test("resolveGatewayNpmPrefix 解析 POSIX 和 Windows 全局 npm 前缀", () => {
  assert.equal(
    resolveGatewayNpmPrefix(
      "/home/alice/.local/share/rcoding/npm/lib/node_modules/@rcoding-lab/gateway",
      "linux",
    ),
    "/home/alice/.local/share/rcoding/npm",
  );
  assert.equal(
    resolveGatewayNpmPrefix(
      "/Users/Alice Smith/.npm-global/lib/node_modules/@rcoding-lab/gateway",
      "darwin",
    ),
    "/Users/Alice Smith/.npm-global",
  );
  assert.equal(
    resolveGatewayNpmPrefix(
      "/home/alice/npm/lib/node_modules/@rcoding-lab/gateway",
      "openharmony",
    ),
    "/home/alice/npm",
  );
  assert.equal(
    resolveGatewayNpmPrefix(
      "C:\\Users\\alice\\AppData\\Roaming\\npm\\node_modules\\@rcoding-lab\\gateway",
      "win32",
    ),
    "C:\\Users\\alice\\AppData\\Roaming\\npm",
  );
});

test("resolveGatewayNpmPrefix 拒绝源码目录和其他包目录", () => {
  assert.throws(
    () => resolveGatewayNpmPrefix("/data/project/services/gateway", "linux"),
    /global npm installation/,
  );
  assert.throws(
    () =>
      resolveGatewayNpmPrefix(
        "/usr/local/lib/node_modules/example/gateway",
        "linux",
      ),
    /global npm installation/,
  );
});

test("updateGatewayService 更新同一前缀的精确版本并使用新版 CLI 刷新服务", async () => {
  const calls: Array<{ command: string; args: string[] }> = [];
  const versions = ["1.4.6", "1.4.7"];
  const result = await updateGatewayService(
    {
      packageRoot:
        "/home/alice/.local/share/rcoding/npm/lib/node_modules/@rcoding-lab/gateway",
      nodePath: "/home/alice/.local/bin/node",
      platform: "linux",
      targetVersion: "1.4.7",
    },
    {
      runCommand: async (command, args) => {
        calls.push({ command, args: [...args] });
        return "ok";
      },
      readPackageVersion: async () => versions.shift() ?? "unexpected",
      existsSync: () => true,
      report: () => {},
    },
  );

  assert.deepEqual(result, {
    previousVersion: "1.4.6",
    currentVersion: "1.4.7",
    npmPrefix: "/home/alice/.local/share/rcoding/npm",
    updatedCliPath:
      "/home/alice/.local/share/rcoding/npm/lib/node_modules/@rcoding-lab/gateway/dist/cli.js",
  });
  assert.deepEqual(calls, [
    {
      command: "npm",
      args: [
        "install",
        "--global",
        "--prefix",
        "/home/alice/.local/share/rcoding/npm",
        "@rcoding-lab/gateway@1.4.7",
        "--no-fund",
        "--no-audit",
      ],
    },
    {
      command: "/home/alice/.local/bin/node",
      args: [
        "/home/alice/.local/share/rcoding/npm/lib/node_modules/@rcoding-lab/gateway/dist/cli.js",
        "service",
        "install",
      ],
    },
    {
      command: "/home/alice/.local/bin/node",
      args: [
        "/home/alice/.local/share/rcoding/npm/lib/node_modules/@rcoding-lab/gateway/dist/cli.js",
        "service",
        "restart",
      ],
    },
    {
      command: "/home/alice/.local/bin/node",
      args: [
        "/home/alice/.local/share/rcoding/npm/lib/node_modules/@rcoding-lab/gateway/dist/cli.js",
        "service",
        "status",
      ],
    },
  ]);
});

test("updateGatewayService npm 更新失败时不操作后台服务", async () => {
  const calls: string[] = [];

  await assert.rejects(
    () =>
      updateGatewayService(
        {
          packageRoot: "/usr/local/lib/node_modules/@rcoding-lab/gateway",
          nodePath: "/usr/local/bin/node",
          platform: "linux",
          targetVersion: "1.4.7",
        },
        {
          runCommand: async (command) => {
            calls.push(command);
            throw new Error("EACCES");
          },
          readPackageVersion: async () => "1.4.6",
          existsSync: () => true,
          report: () => {},
        },
      ),
    /EACCES/,
  );

  assert.deepEqual(calls, ["npm"]);
});

test("updateGatewayService 更新后缺少新版 CLI 时停止服务刷新", async () => {
  const calls: string[] = [];

  await assert.rejects(
    () =>
      updateGatewayService(
        {
          packageRoot: "/usr/local/lib/node_modules/@rcoding-lab/gateway",
          nodePath: "/usr/local/bin/node",
          platform: "linux",
          targetVersion: "1.4.7",
        },
        {
          runCommand: async (command) => {
            calls.push(command);
            return "ok";
          },
          readPackageVersion: async () => "1.4.7",
          existsSync: () => false,
          report: () => {},
        },
      ),
    /updated Gateway CLI is missing/,
  );

  assert.deepEqual(calls, ["npm"]);
});

test("installGatewayVersion 安装结果与目标版本不一致时拒绝激活", async () => {
  const versions = ["1.4.6", "1.4.8"];
  await assert.rejects(
    () => installGatewayVersion(
      {
        packageRoot: "/usr/local/lib/node_modules/@rcoding-lab/gateway",
        nodePath: "/usr/local/bin/node",
        platform: "linux",
        targetVersion: "1.4.7",
      },
      {
        runCommand: async () => "ok",
        readPackageVersion: async () => versions.shift() ?? "",
        existsSync: () => true,
        report: () => {},
      },
    ),
    /installed Gateway version does not match/,
  );
});


test("安装器在 npm 完成后才报告校验，安装期间不重启服务", async () => {
  const events: string[] = [];
  const versions = ["1.5.1", "1.5.2"];
  await installGatewayVersion({
    packageRoot: "/usr/local/lib/node_modules/@rcoding-lab/gateway",
    nodePath: process.execPath, platform: "linux", targetVersion: "1.5.2",
  }, {
    onStage: (stage) => events.push(stage),
    runCommand: async (command) => { events.push(command); return ""; },
    readPackageVersion: async () => versions.shift()!,
    existsSync: () => true, report: () => {},
  });
  assert.deepEqual(events, ["installing", "npm", "verifying"]);
});

test("更新命令限制日志尾部", async () => {
  const result = await runUpdateCommand(process.execPath, ["-e", 'process.stdout.write("x".repeat(200000) + "TAIL")']);
  assert.equal(result.length, 64 * 1024);
  assert.ok(result.endsWith("TAIL"));
});
