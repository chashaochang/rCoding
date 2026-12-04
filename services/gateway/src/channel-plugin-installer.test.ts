import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  ChannelPluginInstaller,
  npmExecutableName,
  type ChannelPluginNpmRunner,
} from "./channel-plugin-installer.js";

const VERSION = "1.2.3";
const INTEGRITY = "sha512-test-integrity";

function packageRoot(projectRoot: string): string {
  return path.join(
    projectRoot,
    "node_modules",
    "@rcodex-lab",
    "channel-feishu",
  );
}

function populateInstalledProject(
  projectRoot: string,
  version = VERSION,
  integrity = INTEGRITY,
): void {
  const root = packageRoot(projectRoot);
  fs.mkdirSync(path.join(root, "dist"), { recursive: true });
  fs.writeFileSync(path.join(root, "dist", "worker.js"), "export {};\n");
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({
    name: "@rcodex-lab/channel-feishu",
    version,
    type: "module",
  }));
  fs.writeFileSync(path.join(root, "rcodex-plugin.json"), JSON.stringify({
    id: "feishu",
    name: "飞书",
    apiVersion: 1,
    entry: "dist/worker.js",
    capabilities: [
      "notification.outbound",
      "conversation.inbound",
      "approval.action",
    ],
  }));
  fs.writeFileSync(path.join(projectRoot, "package-lock.json"), JSON.stringify({
    lockfileVersion: 3,
    packages: {
      "node_modules/@rcodex-lab/channel-feishu": {
        version,
        integrity,
      },
    },
  }));
}

function withTemporaryDirectory(
  callback: (directory: string) => Promise<void>,
): Promise<void> {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "rcoding-plugin-install-"));
  return callback(directory).finally(() => {
    fs.rmSync(directory, { recursive: true, force: true });
  });
}

test("使用精确版本和安全 npm 参数安装官方飞书插件", async () => {
  await withTemporaryDirectory(async (directory) => {
    const calls: Array<{ executable: string; args: string[]; cwd: string }> = [];
    const runner: ChannelPluginNpmRunner = {
      async run(executable, args, cwd) {
        calls.push({ executable, args, cwd });
        populateInstalledProject(cwd);
      },
    };
    const installer = new ChannelPluginInstaller({
      pluginsRoot: directory,
      runner,
      platform: "linux",
    });

    const result = await installer.install("feishu", VERSION);

    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.executable, "npm");
    assert.deepEqual(calls[0]?.args, [
      "install",
      `@rcodex-lab/channel-feishu@${VERSION}`,
      "--ignore-scripts",
      "--omit=dev",
      "--no-audit",
      "--no-fund",
      "--save-exact",
    ]);
    assert.equal(result.state.version, VERSION);
    assert.equal(result.state.integrity, INTEGRITY);
    assert.equal(result.manifest.entryPath, path.join(
      directory,
      "feishu",
      "node_modules",
      "@rcodex-lab",
      "channel-feishu",
      "dist",
      "worker.js",
    ));
    assert.ok(fs.existsSync(result.manifest.entryPath));
  });
});

test("Windows 使用 npm.cmd 且拒绝非精确版本", async () => {
  assert.equal(npmExecutableName("win32"), "npm.cmd");
  assert.equal(npmExecutableName("linux"), "npm");

  await withTemporaryDirectory(async (directory) => {
    const installer = new ChannelPluginInstaller({
      pluginsRoot: directory,
      runner: { async run() { throw new Error("should_not_run"); } },
    });
    await assert.rejects(
      installer.install("feishu", "^1.2.3"),
      /channel_plugin_version_invalid/,
    );
    await assert.rejects(
      installer.install("feishu", "latest"),
      /channel_plugin_version_invalid/,
    );
  });
});

test("校验 lockfile integrity、包版本和符号链接", async () => {
  await withTemporaryDirectory(async (directory) => {
    const missingIntegrity = new ChannelPluginInstaller({
      pluginsRoot: directory,
      runner: {
        async run(_executable, _args, cwd) {
          populateInstalledProject(cwd, VERSION, "");
        },
      },
    });
    await assert.rejects(
      missingIntegrity.install("feishu", VERSION),
      /channel_plugin_integrity_missing/,
    );

    const wrongVersion = new ChannelPluginInstaller({
      pluginsRoot: directory,
      runner: {
        async run(_executable, _args, cwd) {
          populateInstalledProject(cwd, "1.2.4");
        },
      },
    });
    await assert.rejects(
      wrongVersion.install("feishu", VERSION),
      /channel_plugin_version_mismatch/,
    );

    const symlinked = new ChannelPluginInstaller({
      pluginsRoot: directory,
      runner: {
        async run(_executable, _args, cwd) {
          populateInstalledProject(cwd);
          const root = packageRoot(cwd);
          fs.writeFileSync(path.join(cwd, "outside.js"), "export {};\n");
          fs.symlinkSync(path.join(cwd, "outside.js"), path.join(root, "linked.js"));
        },
      },
    });
    await assert.rejects(
      symlinked.install("feishu", VERSION),
      /channel_plugin_symlink_not_allowed/,
    );
  });
});

test("安装操作单飞并在探测失败时恢复旧目录", async () => {
  await withTemporaryDirectory(async (directory) => {
    const currentRoot = path.join(directory, "feishu");
    fs.mkdirSync(currentRoot, { recursive: true });
    fs.writeFileSync(path.join(currentRoot, "old-marker"), "old");

    let releaseRunner: (() => void) | undefined;
    const runnerStarted = new Promise<void>((resolve) => {
      releaseRunner = resolve;
    });
    let markStarted: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const runner: ChannelPluginNpmRunner = {
      async run(_executable, _args, cwd) {
        markStarted?.();
        await runnerStarted;
        populateInstalledProject(cwd);
      },
    };
    const installer = new ChannelPluginInstaller({
      pluginsRoot: directory,
      runner,
      probe: async () => { throw new Error("probe_failed"); },
    });

    const first = installer.install("feishu", VERSION);
    await started;
    await assert.rejects(
      installer.install("feishu", VERSION),
      /channel_plugin_operation_in_progress/,
    );
    releaseRunner?.();
    await assert.rejects(first, /probe_failed/);

    assert.equal(fs.readFileSync(path.join(currentRoot, "old-marker"), "utf8"), "old");
  });
});

test("卸载只删除明确的官方插件目录", async () => {
  await withTemporaryDirectory(async (directory) => {
    const installer = new ChannelPluginInstaller({
      pluginsRoot: directory,
      runner: {
        async run(_executable, _args, cwd) {
          populateInstalledProject(cwd);
        },
      },
    });
    await installer.install("feishu", VERSION);
    const sibling = path.join(directory, "keep.txt");
    fs.writeFileSync(sibling, "keep");

    await installer.uninstall("feishu");

    assert.equal(fs.existsSync(path.join(directory, "feishu")), false);
    assert.equal(fs.readFileSync(sibling, "utf8"), "keep");
  });
});

