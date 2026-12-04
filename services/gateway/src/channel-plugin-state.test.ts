import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { InstalledChannelPluginState } from "./channel-plugin-state.js";
import { GatewayPersistence } from "./persistence.js";

const STATE: InstalledChannelPluginState = {
  id: "feishu",
  packageName: "@rcodex-lab/channel-feishu",
  version: "1.0.0",
  integrity: "sha512-example",
  enabled: true,
  installedAt: "2026-08-28T00:00:00.000Z",
  updatedAt: "2026-08-28T00:00:00.000Z",
};

test("插件状态使用 0600 保存且损坏时降级为空", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "rcoding-plugin-state-"));
  try {
    const persistence = new GatewayPersistence(directory);
    persistence.saveChannelPluginStates([STATE]);

    const filePath = path.join(directory, "channel-plugins.json");
    assert.equal(fs.statSync(filePath).mode & 0o777, 0o600);
    assert.deepEqual(persistence.loadChannelPluginStates(), [STATE]);

    fs.writeFileSync(filePath, "{broken", "utf8");
    assert.deepEqual(persistence.loadChannelPluginStates(), []);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("加载插件状态时丢弃未知插件和不完整记录", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "rcoding-plugin-state-"));
  try {
    fs.writeFileSync(path.join(directory, "channel-plugins.json"), JSON.stringify([
      STATE,
      { ...STATE, id: "unknown" },
      { ...STATE, integrity: "" },
    ]));

    const persistence = new GatewayPersistence(directory);
    assert.deepEqual(persistence.loadChannelPluginStates(), [STATE]);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

