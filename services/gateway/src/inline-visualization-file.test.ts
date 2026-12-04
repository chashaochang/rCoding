import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  MAX_INLINE_VISUALIZATION_BYTES,
  readInlineVisualizationFile,
} from "./inline-visualization-file.js";
import type { RemoteSession } from "./session.js";

async function withWorkspace(
  callback: (workspacePath: string) => Promise<void>,
): Promise<void> {
  const workspacePath = await fs.mkdtemp(
    path.join(os.tmpdir(), "rcoding-inline-vis-"),
  );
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
    prompt: "测试可视化",
    createdAt: "2026-07-20T00:00:00.000Z",
    lastUpdatedAt: "2026-07-20T00:00:00.000Z",
  };
}

test("读取工作区 HTML 时注入严格 CSP", async () => {
  await withWorkspace(async (workspacePath) => {
    await fs.mkdir(path.join(workspacePath, "reports"));
    await fs.writeFile(
      path.join(workspacePath, "reports", "theme.html"),
      "<!doctype html><html><head><title>主题</title></head><body>ok</body></html>",
    );

    const document = await readInlineVisualizationFile({
      session: session(workspacePath),
      relativePath: "reports/theme.html",
      allowedFilesystemRoots: [workspacePath],
    });

    assert.equal(document.displayName, "theme.html");
    assert.match(document.html, /Content-Security-Policy/);
    assert.match(document.html, /default-src 'none'/);
    assert.match(document.html, /connect-src 'none'/);
    assert.match(document.html, /<head>\n<meta[^>]+><title>/);
  });
});

test("无 head 的 HTML 在文档开头注入 CSP", async () => {
  await withWorkspace(async (workspacePath) => {
    await fs.writeFile(path.join(workspacePath, "simple.html"), "<main>ok</main>");
    const document = await readInlineVisualizationFile({
      session: session(workspacePath),
      relativePath: "simple.html",
      allowedFilesystemRoots: [workspacePath],
    });
    assert.match(document.html, /^<meta http-equiv="Content-Security-Policy"/);
  });
});

test("拒绝绝对路径、路径上探和非 HTML 文件", async () => {
  await withWorkspace(async (workspacePath) => {
    for (const [relativePath, expected] of [
      ["/tmp/report.html", /invalid_visualization_path/],
      ["C:\\tmp\\report.html", /invalid_visualization_path/],
      ["../report.html", /invalid_visualization_path/],
      ["report.svg", /unsupported_visualization_type/],
    ] as const) {
      await assert.rejects(
        () =>
          readInlineVisualizationFile({
            session: session(workspacePath),
            relativePath,
            allowedFilesystemRoots: [workspacePath],
          }),
        expected,
      );
    }
  });
});

test("拒绝工作区内任一级符号链接", async () => {
  await withWorkspace(async (workspacePath) => {
    const realDirectory = path.join(workspacePath, "real");
    await fs.mkdir(realDirectory);
    await fs.writeFile(path.join(realDirectory, "report.html"), "<p>ok</p>");
    await fs.symlink(realDirectory, path.join(workspacePath, "linked"), "dir");

    await assert.rejects(
      () =>
        readInlineVisualizationFile({
          session: session(workspacePath),
          relativePath: "linked/report.html",
          allowedFilesystemRoots: [workspacePath],
        }),
      /visualization_symlink_not_allowed/,
    );
  });
});

test("拒绝不存在、超限和非 UTF-8 文件", async () => {
  await withWorkspace(async (workspacePath) => {
    await assert.rejects(
      () =>
        readInlineVisualizationFile({
          session: session(workspacePath),
          relativePath: "missing.html",
          allowedFilesystemRoots: [workspacePath],
        }),
      /visualization_not_found/,
    );

    await fs.writeFile(path.join(workspacePath, "large.html"), "12345");
    await assert.rejects(
      () =>
        readInlineVisualizationFile({
          session: session(workspacePath),
          relativePath: "large.html",
          allowedFilesystemRoots: [workspacePath],
          maxBytes: 4,
        }),
      /visualization_too_large/,
    );

    await fs.writeFile(
      path.join(workspacePath, "invalid.html"),
      Buffer.from([0xc3, 0x28]),
    );
    await assert.rejects(
      () =>
        readInlineVisualizationFile({
          session: session(workspacePath),
          relativePath: "invalid.html",
          allowedFilesystemRoots: [workspacePath],
        }),
      /visualization_invalid_utf8/,
    );
  });
});

test("默认文件大小上限为 4 MiB", () => {
  assert.equal(MAX_INLINE_VISUALIZATION_BYTES, 4 * 1_048_576);
});
