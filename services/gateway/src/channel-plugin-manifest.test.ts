import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { validateOfficialChannelPluginManifest } from "./channel-plugin-manifest.js";

function withPluginFixture(
  callback: (fixture: { installRoot: string; outsideRoot: string }) => void,
): void {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "rcoding-plugin-manifest-"));
  const installRoot = path.join(root, "plugin");
  const outsideRoot = path.join(root, "outside");
  fs.mkdirSync(path.join(installRoot, "dist"), { recursive: true });
  fs.mkdirSync(outsideRoot, { recursive: true });
  fs.writeFileSync(path.join(installRoot, "dist", "worker.js"), "export {};\n");
  try {
    callback({ installRoot, outsideRoot });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function validManifest(): Record<string, unknown> {
  return {
    id: "feishu",
    name: "飞书",
    apiVersion: 1,
    entry: "dist/worker.js",
    capabilities: [
      "notification.outbound",
      "conversation.inbound",
      "approval.action",
    ],
  };
}

test("只接受官方飞书插件清单并解析安装目录内入口", () => {
  withPluginFixture(({ installRoot }) => {
    const result = validateOfficialChannelPluginManifest({
      packageName: "@rcodex-lab/channel-feishu",
      installRoot,
      manifest: validManifest(),
    });

    assert.equal(result.id, "feishu");
    assert.equal(result.entryPath, path.join(installRoot, "dist", "worker.js"));
    assert.deepEqual(result.capabilities, [
      "notification.outbound",
      "conversation.inbound",
      "approval.action",
    ]);
  });
});

test("拒绝非官方包名、未知能力和目录逃逸", () => {
  withPluginFixture(({ installRoot }) => {
    assert.throws(
      () => validateOfficialChannelPluginManifest({
        packageName: "example/channel-feishu",
        installRoot,
        manifest: validManifest(),
      }),
      /channel_plugin_package_not_allowed/,
    );

    assert.throws(
      () => validateOfficialChannelPluginManifest({
        packageName: "@rcodex-lab/channel-feishu",
        installRoot,
        manifest: { ...validManifest(), capabilities: ["filesystem.full"] },
      }),
      /channel_plugin_capabilities_invalid/,
    );

    assert.throws(
      () => validateOfficialChannelPluginManifest({
        packageName: "@rcodex-lab/channel-feishu",
        installRoot,
        manifest: { ...validManifest(), entry: "../outside/worker.js" },
      }),
      /channel_plugin_entry_invalid/,
    );
  });
});

test("拒绝通过符号链接跳出插件安装目录的入口", () => {
  withPluginFixture(({ installRoot, outsideRoot }) => {
    const outsideEntry = path.join(outsideRoot, "worker.js");
    const linkedEntry = path.join(installRoot, "dist", "worker.js");
    fs.writeFileSync(outsideEntry, "export {};\n");
    fs.rmSync(linkedEntry);
    fs.symlinkSync(outsideEntry, linkedEntry);

    assert.throws(
      () => validateOfficialChannelPluginManifest({
        packageName: "@rcodex-lab/channel-feishu",
        installRoot,
        manifest: validManifest(),
      }),
      /channel_plugin_entry_outside_root/,
    );
  });
});

