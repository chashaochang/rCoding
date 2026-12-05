import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { FileSystemGeneratedImageCollector } from "./generated-image-collector.js";

test("collectNewImages 会复制本轮新增图片并返回工作区相对路径", async () => {
  const generatedRoot = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-generated-root-"));
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-generated-workspace-"));
  const oldDirectory = path.join(generatedRoot, "old");
  const newDirectory = path.join(generatedRoot, "new");
  await fs.mkdir(oldDirectory);
  await fs.mkdir(newDirectory);
  await fs.writeFile(path.join(oldDirectory, "before.png"), Buffer.from([1, 2, 3]));

  const collector = new FileSystemGeneratedImageCollector(generatedRoot);
  const snapshot = collector.snapshot();
  await new Promise((resolve) => setTimeout(resolve, 5));
  await fs.writeFile(path.join(newDirectory, "after.png"), Buffer.from([4, 5, 6]));

  const relativePaths = collector.collectNewImages({
    sessionId: "session-1",
    workspacePath,
    snapshot,
  });

  assert.equal(relativePaths.length, 1);
  assert.match(relativePaths[0] ?? "", /^\.rcoding\/generated-images\/session-1\/new-after-[a-f0-9]+\.png$/);

  const copiedPath = path.resolve(workspacePath, relativePaths[0] ?? "");
  assert.deepEqual(await fs.readFile(copiedPath), Buffer.from([4, 5, 6]));
});

test("collectNewImages 不会重复返回 baseline 里已有的图片", async () => {
  const generatedRoot = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-generated-root-"));
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-generated-workspace-"));
  await fs.writeFile(path.join(generatedRoot, "before.png"), Buffer.from([1, 2, 3]));

  const collector = new FileSystemGeneratedImageCollector(generatedRoot);
  const snapshot = collector.snapshot();
  const relativePaths = collector.collectNewImages({
    sessionId: "session-1",
    workspacePath,
    snapshot,
  });

  assert.deepEqual(relativePaths, []);
});
