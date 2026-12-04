import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { listFilesystemDirectory } from "./directory-listing.js";

test("directory listing 仅返回授权根内的直接子目录并稳定排序", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "rcoding-directory-listing-"));
  const outside = await mkdtemp(path.join(os.tmpdir(), "rcoding-directory-outside-"));

  try {
    await mkdir(path.join(root, "zeta"));
    await mkdir(path.join(root, "alpha"));
    await writeFile(path.join(root, "notes.txt"), "notes");
    await symlink(outside, path.join(root, "outside-link"));

    const listing = await listFilesystemDirectory({
      requestedPath: root,
      allowedRoots: [root],
      directoriesOnly: true,
      limit: 500,
    });

    assert.equal(listing.path, root);
    assert.equal(listing.parentPath, null);
    assert.equal(listing.truncated, false);
    assert.equal(listing.limit, 500);
    assert.deepEqual(
      listing.entries.map((entry) => ({ name: entry.name, type: entry.type })),
      [
        { name: "alpha", type: "directory" },
        { name: "zeta", type: "directory" },
      ],
    );
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

test("directory listing 对目录结果执行有界截断", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "rcoding-directory-limit-"));

  try {
    await Promise.all(
      ["delta", "alpha", "charlie", "bravo"].map((name) =>
        mkdir(path.join(root, name)),
      ),
    );

    const listing = await listFilesystemDirectory({
      requestedPath: root,
      allowedRoots: [root],
      directoriesOnly: true,
      limit: 2,
    });

    assert.equal(listing.truncated, true);
    assert.equal(listing.limit, 2);
    assert.deepEqual(
      listing.entries.map((entry) => entry.name),
      ["alpha", "bravo"],
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("directory listing 拒绝授权根之外的目录", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "rcoding-directory-root-"));
  const outside = await mkdtemp(path.join(os.tmpdir(), "rcoding-directory-denied-"));

  try {
    await assert.rejects(
      listFilesystemDirectory({
        requestedPath: outside,
        allowedRoots: [root],
        directoriesOnly: true,
      }),
      /workspace_not_allowed/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

test("directory listing 子目录可返回授权范围内的上级目录", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "rcoding-directory-parent-"));
  const child = path.join(root, "child");

  try {
    await mkdir(child);
    const listing = await listFilesystemDirectory({
      requestedPath: child,
      allowedRoots: [root],
      directoriesOnly: true,
    });

    assert.equal(listing.parentPath, root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

