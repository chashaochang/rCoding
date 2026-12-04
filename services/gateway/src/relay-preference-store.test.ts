import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { GatewayRelayPreferenceStore } from "./relay-preference-store.js";

test("Relay 用户偏好文件缺失时默认关闭", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-relay-pref-"));
  try {
    const store = new GatewayRelayPreferenceStore(
      path.join(directory, "relay-preference.json"),
    );
    assert.deepEqual(await store.load(), { version: 1, enabled: false });
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("Relay 用户偏好使用原子私有文件持久化", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-relay-pref-"));
  const filePath = path.join(directory, "relay-preference.json");
  try {
    const store = new GatewayRelayPreferenceStore(filePath);
    await store.save(true);

    assert.deepEqual(JSON.parse(await fs.readFile(filePath, "utf8")), {
      version: 1,
      enabled: true,
    });
    assert.equal((await fs.stat(filePath)).mode & 0o777, 0o600);
    assert.deepEqual(await fs.readdir(directory), ["relay-preference.json"]);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("Relay 用户偏好损坏时拒绝当作已授权开启", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-relay-pref-"));
  const filePath = path.join(directory, "relay-preference.json");
  try {
    await fs.writeFile(filePath, '{"version":1,"enabled":"yes"}', "utf8");
    const store = new GatewayRelayPreferenceStore(filePath);
    await assert.rejects(() => store.load(), /gateway_relay_preference_invalid/);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});
