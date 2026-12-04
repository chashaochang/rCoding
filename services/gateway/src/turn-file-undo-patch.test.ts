import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { parseTurnPatch, reconstructBefore } from "./turn-file-undo-patch.js";

test("原生 Git 多文件 diff 可以逐字节重建原态，包括 CRLF、中文和无末尾换行", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-undo-patch-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
  try {
    git("init", "-q");
    const originals: Record<string, string> = {
      "中文 名字.txt": "旧的内容\r\n第二行\r\n", "deleted.txt": "删除之前\n",
      "no-eof.txt": "没有换行", "old.txt": "改名时保持内容\n",
      "many.txt": Array.from({ length: 30 }, (_, i) => `line ${i}\n`).join(""),
    };
    for (const [name, content] of Object.entries(originals)) await fs.writeFile(path.join(root, name), content);
    git("add", ".");
    git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "base");
    await fs.writeFile(path.join(root, "中文 名字.txt"), "新的内容\r\n第二行\r\n");
    await fs.unlink(path.join(root, "deleted.txt"));
    await fs.writeFile(path.join(root, "no-eof.txt"), "修改之后\n");
    git("mv", "old.txt", "renamed.txt");
    await fs.writeFile(path.join(root, "many.txt"), originals["many.txt"].replace("line 2\n", "changed 2\n").replace("line 25\n", "changed 25\n"));
    await fs.writeFile(path.join(root, "added.txt"), "新增\n");
    git("add", "-N", "added.txt");
    const patches = parseTurnPatch(git("diff", "--no-ext-diff", "--no-textconv", "HEAD", "--"), root);
    assert.equal(patches.length, 6);
    for (const patch of patches) {
      const current = patch.afterPath ? await fs.readFile(path.join(root, patch.afterPath), "utf8") : null;
      assert.equal(reconstructBefore(patch, current), patch.beforePath ? originals[patch.beforePath] : null);
    }
    assert.equal(patches.find((p) => p.afterPath === "renamed.txt")?.beforePath, "old.txt");
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

const simple = "diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-old\n+new\n";
test("不模糊定位，不接受被修改或缺行的补丁", () => {
  const patch = parseTurnPatch(simple, "/workspace")[0];
  assert.equal(reconstructBefore(patch, "new\n"), "old\n");
  assert.throws(() => reconstructBefore(patch, "another\n"), /后续修改|匹配/);
  assert.throws(() => reconstructBefore(patch, "prefix\nnew\n"), /后续修改|匹配/);
  assert.throws(() => parseTurnPatch(simple.replace("+new\n", ""), "/workspace"));
  assert.throws(() => parseTurnPatch(simple + "[truncated]", "/workspace"));
});

test("拒绝越界、Git 元数据、二进制、符号链接和重复文件", () => {
  for (const unsafe of ["../outside", ".git/config", ".GiT/config", "a/../../outside"]) {
    assert.throws(() => parseTurnPatch(simple.replaceAll("a.txt", unsafe), "/workspace"));
  }
  assert.throws(() => parseTurnPatch(simple + simple, "/workspace"));
  assert.throws(() => parseTurnPatch("diff --git a/a b/a\nnew file mode 120000\n--- /dev/null\n+++ b/a\n@@ -0,0 +1 @@\n+/etc/passwd\n", "/workspace"));
  assert.throws(() => parseTurnPatch("diff --git a/a b/a\nBinary files a/a and b/a differ\n", "/workspace"));
});

test("新增和删除空文件，缺少末尾换行标记，以及原生绝对路径", () => {
  const added = parseTurnPatch("diff --git a/empty b/empty\nnew file mode 100644\nindex 0000000..e69de29\n", "/workspace")[0];
  assert.equal(reconstructBefore(added, ""), null);
  assert.throws(() => reconstructBefore(added, "manual"));
  const deleted = parseTurnPatch("diff --git a/empty b/empty\ndeleted file mode 100644\nindex e69de29..0000000\n", "/workspace")[0];
  assert.equal(reconstructBefore(deleted, null), "");
  const absolute = parseTurnPatch(simple.replaceAll("a/a.txt", "a//workspace/a.txt").replaceAll("b/a.txt", "b//workspace/a.txt"), "/workspace")[0];
  assert.equal(absolute.afterPath, "a.txt");
  const noNewline = parseTurnPatch(simple.replace("-old\n", "-old\n\\ No newline at end of file\n").replace("+new\n", "+new\n\\ No newline at end of file\n"), "/workspace")[0];
  assert.equal(reconstructBefore(noNewline, "new"), "old");
});

test("不把截断文件头视为空文件或纯改名，Git 摘要验证整份重建内容", () => {
  assert.throws(() => parseTurnPatch("diff --git a/a b/a\ndeleted file mode 100644\n", "/workspace"));
  assert.throws(() => parseTurnPatch("diff --git a/old b/new\nrename from old\nrename to new\n", "/workspace"));
  const truncated = parseTurnPatch("diff --git a/a b/a\ndeleted file mode 100644\nindex 3367afd..0000000\n", "/workspace")[0];
  assert.throws(() => reconstructBefore(truncated, null), /后续修改|匹配/);
  const changed = parseTurnPatch(simple.replace("--- a/", "index 3367afd..3e75765 100644\n--- a/"), "/workspace")[0];
  assert.equal(reconstructBefore(changed, "new\n"), "old\n");
  assert.throws(() => reconstructBefore(changed, "new\nmanual outside hunk\n"), /后续修改|匹配/);
});
