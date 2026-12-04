import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { prepareWorkspaceDirectory } from "./workspace-directory.js";

test("允许根目录内的缺失工作目录会被异步创建", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-workspace-root-"));
  try {
    const target = path.join(root, "nested", "project");
    const prepared = await prepareWorkspaceDirectory(target, [root]);

    assert.equal(prepared, await fs.realpath(target));
    assert.equal((await fs.stat(target)).isDirectory(), true);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("允许根目录外的工作目录不会产生文件系统副作用", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-workspace-root-"));
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-workspace-outside-"));
  const target = path.join(outside, "should-not-exist");
  try {
    await assert.rejects(
      () => prepareWorkspaceDirectory(target, [root]),
      /workspace_not_allowed/,
    );
    await assert.rejects(() => fs.stat(target), { code: "ENOENT" });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
    await fs.rm(outside, { recursive: true, force: true });
  }
});

test("工作目录指向普通文件时返回稳定错误", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-workspace-file-"));
  const target = path.join(root, "project.txt");
  try {
    await fs.writeFile(target, "not a directory");
    await assert.rejects(
      () => prepareWorkspaceDirectory(target, [root]),
      /workspace_not_directory/,
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("缺失目录不能通过根目录内的符号链接创建到允许范围外", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-workspace-root-"));
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-workspace-outside-"));
  const link = path.join(root, "outside-link");
  const target = path.join(link, "should-not-exist");
  try {
    await fs.symlink(outside, link, process.platform === "win32" ? "junction" : "dir");
    await assert.rejects(
      () => prepareWorkspaceDirectory(target, [root]),
      /workspace_not_allowed/,
    );
    await assert.rejects(
      () => fs.stat(path.join(outside, "should-not-exist")),
      { code: "ENOENT" },
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
    await fs.rm(outside, { recursive: true, force: true });
  }
});
