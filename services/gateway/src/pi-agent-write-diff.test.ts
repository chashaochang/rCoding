import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createPiWriteDiffTool, PI_WRITE_SNAPSHOT_BYTES, writePatch } from "./pi-agent-write-diff.js";

test("write 补丁保留新建/无变更/EOF 换行差异及上下文", () => {
  assert.match(writePatch("", "hello\n", "x", true), /^--- \/dev\/null\n\+\+\+ b\/x\n@@ -0,0 \+1,1 @@\n\+hello\n$/);
  assert.equal(writePatch("x", "x", "x", false), "");
  assert.match(writePatch("a", "a\n", "x", false), /-a\n\\ No newline at end of file\n\+a\n/);
  assert.match(writePatch("head\nold\nend\n", "head\nnew\nend\n", "x", false), / head\n-old\n\+new\n end\n/);
});

// 替身只复现 SDK operations 的调用边界；真实 SDK 队列/审批另有回环验收。
const factory = (cwd: string, options?: any) => ({ name: "write", execute: async (_id: string, args: any, signal?: AbortSignal) => {
  signal?.throwIfAborted();
  await options.operations.writeFile(path.resolve(cwd, args.path), args.content);
  signal?.throwIfAborted();
  return { content: [{ type: "text", text: "saved" }], details: undefined };
} });

test("write 单次快照：并行文件隔离、新建/覆盖/原样及二进制超限降级", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-write-diff-"));
  try {
    const tool = createPiWriteDiffTool({ createWriteToolDefinition: factory }, root)!;
    const run = (file: string, content: string, signal?: AbortSignal) => tool.execute(file, { path: file, content }, signal);
    const [one, two] = await Promise.all([run("one", "first\n"), run("two", "second\n")]);
    assert.equal(one.details.fileChangeKind, "created");
    assert.match(one.details.patch, /\+first/);
    assert.match(two.details.patch, /\+second/);
    const overwritten = await run("one", "next\n");
    assert.equal(overwritten.details.fileChangeKind, "modified");
    assert.match(overwritten.details.patch, /-first\n\+next/);
    assert.equal((await run("one", "next\n")).details.fileChangeKind, "unchanged");
    await writeFile(path.join(root, "binary"), Buffer.from([0, 255]));
    assert.equal((await run("binary", "text")).details.diffUnavailable, true);
    await writeFile(path.join(root, "large"), "a".repeat(PI_WRITE_SNAPSHOT_BYTES + 1));
    assert.equal((await run("large", "small")).details.diffUnavailable, true);
    assert.equal(await readFile(path.join(root, "large"), "utf8"), "small");
    assert.equal((await run("large-new", "a".repeat(PI_WRITE_SNAPSHOT_BYTES + 1))).details.diffUnavailable, true);
    await symlink(path.join(root, "one"), path.join(root, "link"));
    assert.equal((await run("link", "linked")).details.diffUnavailable, true);
    assert.equal((await run("many-lines", "\n".repeat(20_001))).details.diffUnavailable, true);
    const abort = new AbortController(); abort.abort();
    await assert.rejects(run("one", "cancelled", abort.signal));
    assert.equal(await readFile(path.join(root, "one"), "utf8"), "linked");
  } finally { await rm(root, { recursive: true, force: true }); }
});
