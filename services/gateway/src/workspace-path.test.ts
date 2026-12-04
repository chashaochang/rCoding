import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import {
  isPathWithinAllowedRoots,
  normalizeAllowedFilesystemRoots,
  normalizeWorkspacePath,
} from "./workspace-path.js";

test("normalizeWorkspacePath 清理尾部斜杠和相对片段", () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "rcoding-workspace-"));
  const nested = path.join(workspace, "repo");
  fs.mkdirSync(nested);

  assert.equal(
    normalizeWorkspacePath(path.join(nested, "..", "repo", path.sep)),
    fs.realpathSync.native(nested),
  );
});

test("normalizeWorkspacePath 对不存在路径退回到 path.resolve", () => {
  const missing = path.join(os.tmpdir(), "rcoding-missing", "..", "rcoding-next");
  assert.equal(normalizeWorkspacePath(missing), path.resolve(missing));
});

test("isPathWithinAllowedRoots 使用规范路径判断目录边界", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "rcoding-root-"));
  const child = path.join(root, "project");
  const sibling = `${root}-other`;
  fs.mkdirSync(child);
  fs.mkdirSync(sibling);

  const allowedRoots = normalizeAllowedFilesystemRoots([`${root}${path.sep}`]);

  assert.equal(isPathWithinAllowedRoots(child, allowedRoots), true);
  assert.equal(isPathWithinAllowedRoots(sibling, allowedRoots), false);
});
