import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { CodexProviderArchiveTransfer } from "./codex-provider-archive-transfer.js";
import { CodexSessionImportService } from "./codex-session-import.js";

test("旧归档按绑定单飞迁移，保留原件且多根索引优先独立目录", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-archive-transfer-"));
  try {
    const legacy = path.join(root, "legacy", "sessions");
    const target = path.join(root, "private");
    await fs.mkdir(legacy, { recursive: true }); await fs.mkdir(target);
    const id = "11111111-1111-1111-1111-111111111111";
    const file = path.join(legacy, `rollout-2026-10-06T00-00-00-${id}.jsonl`);
    const content = JSON.stringify({ type: "session_meta", payload: { id, cwd: root } }) + "\n";
    await fs.writeFile(file, content);
    await fs.writeFile(path.join(root, "legacy", "auth.json"), "private-credentials");
    const importer = new CodexSessionImportService(() => [path.join(target, "sessions"), legacy]);
    let lookups = 0;
    const transfer = new CodexProviderArchiveTransfer(legacy, async (threadId) => {
      lookups++; return importer.findArchivePathByThreadId(threadId);
    });
    await Promise.all(Array.from({ length: 4 }, () => transfer.recover(id, "compatible", target)));
    assert.equal(lookups, 1);
    assert.equal(await fs.readFile(file, "utf8"), content);
    const destination = path.join(target, "sessions", path.basename(file));
    assert.equal(await fs.readFile(destination, "utf8"), content);
    await assert.rejects(fs.stat(path.join(target, "auth.json")), { code: "ENOENT" });
    importer.invalidateArchiveIndex();
    assert.equal(await importer.findArchivePathByThreadId(id), destination);
    const offset = Buffer.byteLength(content);
    await fs.appendFile(destination, JSON.stringify({ timestamp: "2026-10-06T00:00:01Z", type: "event_msg",
      payload: { type: "agent_message", message: "私有归档新回答" } }) + "\n");
    const increment = await importer.loadReplayIncrementByThreadId(id, { archivePath: file, offset });
    assert.equal(increment?.archivePath, destination);
    assert.equal(increment?.events.length, 1);
    const imageIncrement = await importer.loadGeneratedImageIncrementByThreadId(id, { archivePath: file, offset, partialLine: "" });
    assert.equal(imageIncrement?.archivePath, destination);
    await transfer.recover(id, "compatible", target);
    assert.equal(await fs.readFile(file, "utf8"), content);
    const other = path.join(root, "other"); await fs.mkdir(other);
    await assert.rejects(transfer.recover(id, "other", other), /codex_archive_provider_mismatch/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test("归档 ID 或规模不符合时拒绝迁移，不以错误历史创建新线程", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-archive-limit-"));
  try {
    const legacy = path.join(root, "sessions"); const target = path.join(root, "private");
    await fs.mkdir(legacy); await fs.mkdir(target);
    const file = path.join(legacy, "rollout.jsonl");
    await fs.writeFile(file, JSON.stringify({ type: "session_meta", payload: { id: "wrong-thread" } }));
    const transfer = new CodexProviderArchiveTransfer(legacy, async () => file);
    await assert.rejects(transfer.recover("expected-thread", "provider", target), /codex_archive_thread_mismatch/);
    const handle = await fs.open(file, "r+");
    try { await handle.truncate(256 * 1024 * 1024 + 1); } finally { await handle.close(); }
    await assert.rejects(transfer.recover("expected-thread", "provider", target), /codex_archive_migration_size_limit/);
    await assert.rejects(fs.stat(path.join(target, "sessions")), { code: "ENOENT" });
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
