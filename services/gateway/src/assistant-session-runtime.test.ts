import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AssistantSessionRuntime } from "./assistant-session-runtime.js";

test("日常助手运行目录只由安全会话 id 生成", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-assistant-test-"));
  const runtime = new AssistantSessionRuntime(root);

  assert.equal(runtime.workspacePath("session-a"), path.join(root, "session-a"));
  assert.equal(
    runtime.attachmentDirectory("session-a"),
    path.join(root, "session-a", ".rcoding", "attachments", "session-a"),
  );
  assert.throws(() => runtime.workspacePath("../escape"), /invalid_session_id/);

  const workspace = await runtime.ensureWorkspace("session-a");
  assert.equal((await fs.stat(workspace)).mode & 0o777, 0o700);
  await runtime.removeWorkspace("session-a");
  await assert.rejects(fs.stat(workspace));
  await fs.rm(root, { recursive: true, force: true });
});

test("附件路径不能通过符号链接或相对路径逃逸", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-assistant-test-"));
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-assistant-outside-"));
  const runtime = new AssistantSessionRuntime(root);
  const attachmentDirectory = await runtime.ensureAttachmentDirectory("session-a");

  assert.throws(
    () => runtime.resolveAttachmentPath("session-a", "../secret.png"),
    /invalid_attachment_name/,
  );
  await fs.rm(attachmentDirectory, { recursive: true, force: true });
  await fs.symlink(outside, attachmentDirectory, "dir");
  assert.throws(
    () => runtime.resolveAttachmentPath("session-a", "image.png"),
    /assistant_symlink_escape/,
  );

  await fs.rm(root, { recursive: true, force: true });
  await fs.rm(outside, { recursive: true, force: true });
});

test("旧附件可读取，新附件写入 .rcoding，旧目录仍校验符号链接", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-assistant-legacy-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const runtime = new AssistantSessionRuntime(root);
  const legacyDirectory = path.join(root, "session-a", ".rcodex", "attachments", "session-a");
  await fs.mkdir(legacyDirectory, { recursive: true });
  const legacyFile = path.join(legacyDirectory, "image.png");
  await fs.writeFile(legacyFile, "legacy-image");
  assert.equal(runtime.resolveAttachmentPath("session-a", "image.png"), legacyFile);
  const newDirectory = await runtime.ensureAttachmentDirectory("session-a");
  assert.equal(newDirectory, path.join(root, "session-a", ".rcoding", "attachments", "session-a"));
  assert.equal(runtime.resolveAttachmentPath("session-a", "image.png"), legacyFile);
  await fs.rm(legacyFile);
  await fs.symlink(path.join(newDirectory, "other.png"), legacyFile);
  await fs.writeFile(path.join(newDirectory, "other.png"), "other-image");
  assert.throws(() => runtime.resolveAttachmentPath("session-a", "image.png"), /assistant_symlink_escape/);
});
