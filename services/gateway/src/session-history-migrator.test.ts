import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { ServerMessage } from "./protocol.js";
import { SegmentedEventHistoryStore } from "./segmented-event-history.js";
import { SessionHistoryMigrator } from "./session-history-migrator.js";
import type { SessionTimelineEntry } from "./session-history.js";

function entry(index: number): SessionTimelineEntry {
  const message: ServerMessage = {
    type: "session-output",
    sessionId: "s1",
    timestamp: new Date(Date.UTC(2026, 6, 11, 0, 0, index)).toISOString(),
    payload: {
      sessionId: "s1",
      stream: "stdout",
      chunk: `history-${index}-${"x".repeat(48)}`,
      format: "text",
    },
  };
  return { message };
}

test("旧单文件只提取末尾活动窗口并整体移动到备份", async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "rcoding-migrate-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const eventsDir = path.join(dataDir, "events");
  fs.mkdirSync(eventsDir, { recursive: true });
  const legacyPath = path.join(eventsDir, "s1.jsonl");
  const lines = Array.from({ length: 8 }, (_, index) =>
    JSON.stringify(entry(index)),
  );
  fs.writeFileSync(legacyPath, `${lines.join("\n")}\n`, "utf8");
  const store = new SegmentedEventHistoryStore(dataDir, {
    segmentMaxBytes: 260,
    activeSegmentLimit: 3,
  });
  const migrator = new SessionHistoryMigrator(dataDir, store, {
    activeHistoryMaxBytes: Buffer.byteLength(`${lines.slice(-3).join("\n")}\n`),
  });

  migrator.start();
  await migrator.waitForIdle();
  await store.flushMaintenance();

  assert.equal(fs.existsSync(legacyPath), false);
  assert.equal(
    fs.existsSync(path.join(dataDir, "events-backup", "s1", "legacy.jsonl")),
    true,
  );
  assert.deepEqual(
    store.loadRecentEntries("s1", 10).map((item) => item.message.timestamp),
    [5, 6, 7].map((index) =>
      new Date(Date.UTC(2026, 6, 11, 0, 0, index)).toISOString(),
    ),
  );
  await store.close();
});

test("活动分段已经完整时只归档遗留单文件，不重复导入", async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "rcoding-recover-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const store = new SegmentedEventHistoryStore(dataDir);
  store.append("s1", entry(9));
  await store.flush("s1");
  const legacyPath = path.join(dataDir, "events", "s1.jsonl");
  fs.writeFileSync(legacyPath, `${JSON.stringify(entry(1))}\n`, "utf8");
  const migrator = new SessionHistoryMigrator(dataDir, store);

  migrator.start();
  await migrator.waitForIdle();

  assert.deepEqual(
    store.loadRecentEntries("s1", 10).map((item) => item.message.timestamp),
    [new Date(Date.UTC(2026, 6, 11, 0, 0, 9)).toISOString()],
  );
  assert.equal(fs.existsSync(legacyPath), false);
  await store.close();
});

test("迁移启动时会清理上次中断留下的临时目录", async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "rcoding-resume-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const eventsDir = path.join(dataDir, "events");
  fs.mkdirSync(path.join(eventsDir, ".s1.migrating"), { recursive: true });
  fs.writeFileSync(
    path.join(eventsDir, ".s1.migrating", "partial.jsonl"),
    "partial",
    "utf8",
  );
  fs.writeFileSync(
    path.join(eventsDir, "s1.jsonl"),
    `${JSON.stringify(entry(1))}\n`,
    "utf8",
  );
  const store = new SegmentedEventHistoryStore(dataDir);
  const migrator = new SessionHistoryMigrator(dataDir, store);

  migrator.start();
  await migrator.waitForIdle();

  assert.equal(fs.existsSync(path.join(eventsDir, ".s1.migrating")), false);
  assert.equal(store.loadRecentEntries("s1", 10).length, 1);
  await store.close();
});
