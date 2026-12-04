import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { UndoWorkspaceAccess, undoHash } from "./turn-file-undo-files.js";

test("受保护读写保留精确内容、权限，拒绝后续修改", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-undo-files-"));
  const access = new UndoWorkspaceAccess([root], path.join(root, "private"));
  try {
    const workspace = await access.resolve(root);
    await fs.writeFile(path.join(root, "a"), "before\r\n", { mode: 0o755 });
    const before = (await access.read(workspace, "a"))!;
    const bytes = Buffer.from("after\n");
    const after = { sha256: undoHash(bytes), bytes: bytes.length, mode: 0o755 };
    await access.write(workspace, "a", before.image, after, bytes);
    assert.equal((await access.read(workspace, "a"))?.image.sha256, after.sha256);
    await fs.writeFile(path.join(root, "a"), "manual");
    await assert.rejects(access.write(workspace, "a", after, before.image, before.content), { code: "conflict" });
    assert.equal(await fs.readFile(path.join(root, "a"), "utf8"), "manual");
    await access.write(workspace, "new/nested/a", null, after, bytes);
    await access.write(workspace, "new/nested/a", after, null, null);
    assert.equal(await access.read(workspace, "new/nested/a"), null);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test("拒绝文件与父目录符号链接、硬链接、Git 元数据和私有记录路径", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-undo-links-"));
  const access = new UndoWorkspaceAccess([root], path.join(root, "private"));
  try {
    const workspace = await access.resolve(root);
    await fs.writeFile(path.join(root, "a"), "private");
    await fs.symlink(path.join(root, "a"), path.join(root, "sym"));
    await fs.symlink(root, path.join(root, "dir"));
    for (const name of ["sym", "dir/a", "../outside", ".git/config", "private/data"]) {
      await assert.rejects(access.read(workspace, name), { code: "unsafe_path" });
    }
    await fs.link(path.join(root, "a"), path.join(root, "hard"));
    await assert.rejects(access.read(workspace, "hard"), { code: "unsafe_path" });
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test("准备写入失败清理临时文件，保留原内容", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-undo-fail-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const access = new UndoWorkspaceAccess([root], path.join(root, "records"));
  await fs.writeFile(path.join(root, "a"), "original");
  const workspace = await access.resolve(root);
  const before = (await access.read(workspace, "a"))!;
  const desired = Buffer.from("replacement");
  const originalOpen = fs.open;
  t.mock.method(fs, "open", async (...args: Parameters<typeof fs.open>) => {
    const handle = await originalOpen(...args);
    if (String(args[0]).includes(".rcoding-undo-")) handle.sync = async () => { throw new Error("injected sync failure"); };
    return handle;
  });
  await assert.rejects(access.write(workspace, "a", before.image, { sha256: undoHash(desired), bytes: desired.length, mode: before.image.mode }, desired), /sync failure/);
  assert.deepEqual(await fs.readdir(root), ["a"]);
  assert.equal(await fs.readFile(path.join(root, "a"), "utf8"), "original");
});
