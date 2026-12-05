import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { prepareDesktopUserDataDirectory } from "../src/user-data-directory.js";

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "rcoding-desktop-migration-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return {
    root,
    legacy: path.join(root, "rCodex Desktop"),
    current: path.join(root, "rCoding Desktop"),
  };
}

test("新安装使用 rCoding 数据目录且不创建旧目录", (t) => {
  const { root, current, legacy } = fixture(t);
  assert.equal(prepareDesktopUserDataDirectory(root), current);
  assert.equal(fs.existsSync(legacy), false);
});

test("迁移桌面配置和浏览器存储并保留旧路径兼容链接", (t) => {
  const { root, current, legacy } = fixture(t);
  fs.mkdirSync(path.join(legacy, "Partitions"), { recursive: true });
  fs.writeFileSync(path.join(legacy, "desktop-config.json"), "existing-config");
  fs.writeFileSync(path.join(legacy, "Partitions", "session"), "existing-login");
  assert.equal(prepareDesktopUserDataDirectory(root), current);
  assert.equal(prepareDesktopUserDataDirectory(root), current);
  assert.equal(fs.realpathSync(legacy), fs.realpathSync(current));
  assert.equal(fs.readFileSync(path.join(current, "desktop-config.json"), "utf8"), "existing-config");
  assert.equal(fs.readFileSync(path.join(current, "Partitions", "session"), "utf8"), "existing-login");
});

test("并发启动可接受另一进程在 rename 前完成迁移", (t) => {
  const { root, current, legacy } = fixture(t);
  fs.mkdirSync(legacy);
  fs.writeFileSync(path.join(legacy, "desktop-config.json"), "existing-config");
  const rename = fs.renameSync;
  let interleaved = false;
  t.mock.method(fs, "renameSync", (from, to) => {
    if (from === legacy && to === current && !interleaved) {
      interleaved = true;
      prepareDesktopUserDataDirectory(root);
    }
    rename(from, to);
  });

  assert.equal(prepareDesktopUserDataDirectory(root), current);
  assert.equal(interleaved, true);
  assert.equal(fs.realpathSync(legacy), fs.realpathSync(current));
  assert.equal(fs.readFileSync(path.join(current, "desktop-config.json"), "utf8"), "existing-config");
});

test("迁移接受空目标目录且保留非空冲突目录", (t) => {
  const { root, current, legacy } = fixture(t);
  fs.mkdirSync(current);
  fs.mkdirSync(legacy);
  fs.writeFileSync(path.join(legacy, "desktop-config.json"), "legacy-config");
  prepareDesktopUserDataDirectory(root);
  fs.unlinkSync(legacy);
  fs.mkdirSync(legacy);
  fs.writeFileSync(path.join(legacy, "desktop-config.json"), "other-config");
  assert.throws(() => prepareDesktopUserDataDirectory(root), /conflicting directories/);
  assert.equal(fs.readFileSync(path.join(current, "desktop-config.json"), "utf8"), "legacy-config");
  assert.equal(fs.readFileSync(path.join(legacy, "desktop-config.json"), "utf8"), "other-config");
});
