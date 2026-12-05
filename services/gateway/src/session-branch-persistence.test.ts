import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { SegmentedEventHistoryStore } from "./segmented-event-history.js";
import { SessionHistoryStore, type SessionTimelineEntry } from "./session-history.js";
import { copyBranchHistory } from "./session-branch-history.js";
import { copyAssistantBranchFiles, remapAssistantBranchPaths } from "./session-branch-files.js";

function entry(index: number): SessionTimelineEntry {
  const turnId = `turn-${Math.floor(index / 10)}`;
  return { message: { type: "session-output", sessionId: "source", timestamp: new Date(1_792_000_000_000 + index).toISOString(),
    payload: { sessionId: "source", stream: "event", eventType: index % 10 === 9 ? "turn/completed" : "item/completed",
      jsonPayload: { turnId, turn: { id: turnId, status: "completed" }, item: { id: `item-${index}`, text: "历史正文".repeat(20) } } } } };
}

test("千轮万条历史按独立分段快照承接，缓存有界，分页与来源删除后读取正确", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-branch-history-"));
  const disk = new SegmentedEventHistoryStore(root, { segmentMaxBytes: 64 * 1024, activeSegmentLimit: 2 });
  t.after(async () => { await disk.close(); await fs.rm(root, { recursive: true, force: true }); });
  const history = new SessionHistoryStore({ maxCachedEntries: 50,
    streamSessionHistory: (id) => disk.streamEntries(id),
    flushSessionHistory: (id) => disk.flush(id), deleteSessionHistory: (id) => disk.delete(id),
    loadRecentSessionHistoryEntries: (id, limit) => disk.loadRecentEntries(id, limit),
  }, (id, value) => disk.append(id, value));
  for (let index = 0; index < 10_000; index++) {
    history.append("source", entry(index).message);
    if (index % 100 === 0) await history.flush("source");
  }
  await history.flush("source");
  const started = performance.now();
  const result = await copyBranchHistory(history, "source", "branch", "turn-499");
  const elapsed = performance.now() - started;
  assert.equal(result.copiedEntries, 5_000);
  await disk.flushMaintenance();
  history.delete("source");
  let count = 0;
  for await (const event of history.streamEntries("branch")) { assert.equal(event.message.sessionId, "branch"); count++; }
  assert.equal(count, 5_000);
  const page = history.listRecentEntries("branch", 100);
  assert.equal(page.length, 100);
  t.diagnostic(JSON.stringify({ sourceTurns: 1000, sourceEvents: 10_000, copiedEvents: count, copyMs: Math.round(elapsed * 100) / 100,
    rssMiB: Math.round(process.memoryUsage().rss / 1024 / 1024), cacheEntries: 50, pageEntries: page.length }));
});

test("迁移留下的完整旧归档与尾部分段不会重复复制", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-branch-legacy-"));
  const disk = new SegmentedEventHistoryStore(root);
  t.after(async () => { await disk.close(); await fs.rm(root, { recursive: true, force: true }); });
  const backup = path.join(root, "events-backup", "source");
  await fs.mkdir(backup, { recursive: true });
  await fs.writeFile(path.join(backup, "legacy.jsonl"), Array.from({ length: 10 }, (_, index) => JSON.stringify(entry(index))).join("\n") + "\n");
  for (let index = 5; index < 20; index++) disk.append("source", entry(index));
  await disk.flush("source");
  const events: SessionTimelineEntry[] = [];
  for await (const value of disk.streamEntries("source")) events.push(value);
  assert.equal(events.length, 20);
  assert.deepEqual(events.map((value) => value.message.timestamp), Array.from({ length: 20 }, (_, index) => entry(index).message.timestamp));
});

test("助手分支资源独立复制，源资源修改删除不影响分支，并拒绝外部链接", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-branch-files-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const source = path.join(root, "source");
  const target = path.join(root, "target");
  await fs.mkdir(path.join(source, ".rcodex", "attachments"), { recursive: true });
  const relative = path.join(".rcodex", "attachments", "image.png");
  await fs.writeFile(path.join(source, relative), "原图片");
  await copyAssistantBranchFiles(source, target);
  await fs.writeFile(path.join(source, relative), "修改图片");
  assert.equal(await fs.readFile(path.join(target, relative), "utf8"), "原图片");
  await fs.symlink(root, path.join(source, "external"));
  await assert.rejects(copyAssistantBranchFiles(source, path.join(root, "invalid")), /外部链接/);
});

test("目录迁移后分支重写旧绝对附件路径和提取文本路径", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-branch-migration-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const currentRoot = path.join(root, ".rcoding");
  const legacyRoot = path.join(root, ".rcodex");
  const relativeFile = path.join("source", ".rcodex", "attachments", "source", "file.png");
  await fs.mkdir(path.dirname(path.join(currentRoot, relativeFile)), { recursive: true });
  await fs.writeFile(path.join(currentRoot, relativeFile), "image");
  await fs.writeFile(path.join(currentRoot, `${relativeFile}.txt`), "extracted text");
  await fs.symlink(currentRoot, legacyRoot, process.platform === "win32" ? "junction" : "dir");
  const source = path.join(currentRoot, "source");
  const target = path.join(currentRoot, "branch");
  const event = {
    type: "session-user-input" as const, sessionId: "source", timestamp: "",
    payload: { sessionId: "source", prompt: "", attachments: [{
      id: "image", kind: "image" as const, originalName: "file.png",
      relativePath: ".rcodex/attachments/source/file.png", size: 5, mimeType: "image/png",
      absolutePath: path.join(legacyRoot, relativeFile),
      extractedTextAbsolutePath: path.join(legacyRoot, `${relativeFile}.txt`),
    }] },
  };

  const remapped = remapAssistantBranchPaths(event, source, target) as typeof event;
  const expected = path.join(target, path.relative(source, path.join(currentRoot, relativeFile)));
  assert.equal(remapped.payload.attachments[0]!.absolutePath, expected);
  assert.equal(remapped.payload.attachments[0]!.extractedTextAbsolutePath, `${expected}.txt`);
  await copyAssistantBranchFiles(source, target);
  await fs.rm(source, { recursive: true });
  assert.equal(await fs.readFile(expected, "utf8"), "image");
});
