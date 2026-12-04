import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { resolveSessionImageFile } from "./session-image.js";
import type { RemoteSession } from "./session.js";

async function withWorkspace(
  callback: (workspacePath: string) => Promise<void>,
): Promise<void> {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-image-"));
  try {
    await callback(workspacePath);
  } finally {
    await fs.rm(workspacePath, { recursive: true, force: true });
  }
}

function session(workspacePath: string): RemoteSession {
  return {
    id: "session-1",
    provider: "codex",
    title: "测试会话",
    workspacePath,
    status: "completed",
    command: "codex app-server",
    args: [],
    prompt: "测试图片",
    createdAt: "2026-06-08T00:00:00.000Z",
    lastUpdatedAt: "2026-06-08T00:00:00.000Z",
  };
}

test("resolveSessionImageFile 允许读取工作区内图片", async () => {
  await withWorkspace(async (workspacePath) => {
    await fs.mkdir(path.join(workspacePath, "images"));
    await fs.writeFile(path.join(workspacePath, "images", "result.png"), Buffer.from([1, 2, 3]));

    const file = await resolveSessionImageFile({
      session: session(workspacePath),
      relativePath: "images/result.png",
      allowedFilesystemRoots: [workspacePath],
    });

    assert.equal(file.mimeType, "image/png");
    assert.equal(file.size, 3);
    assert.equal(file.absolutePath, path.join(workspacePath, "images", "result.png"));
  });
});

test("resolveSessionImageFile 拒绝路径上探", async () => {
  await withWorkspace(async (workspacePath) => {
    await assert.rejects(
      () => resolveSessionImageFile({
        session: session(workspacePath),
        relativePath: "../secret.png",
        allowedFilesystemRoots: [workspacePath],
      }),
      /image_path_escape|image_not_found/,
    );
  });
});

test("resolveSessionImageFile 拒绝非图片扩展名", async () => {
  await withWorkspace(async (workspacePath) => {
    await fs.writeFile(path.join(workspacePath, "notes.txt"), "hello");

    await assert.rejects(
      () => resolveSessionImageFile({
        session: session(workspacePath),
        relativePath: "notes.txt",
        allowedFilesystemRoots: [workspacePath],
      }),
      /unsupported_image_type/,
    );
  });
});

test("resolveSessionImageFile 拒绝不在白名单内的工作区", async () => {
  await withWorkspace(async (workspacePath) => {
    await fs.writeFile(path.join(workspacePath, "result.png"), Buffer.from([1]));

    await assert.rejects(
      () => resolveSessionImageFile({
        session: session(workspacePath),
        relativePath: "result.png",
        allowedFilesystemRoots: [path.join(workspacePath, "other")],
      }),
      /workspace_not_allowed/,
    );
  });
});
