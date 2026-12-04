import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { ServerMessage } from "./protocol.js";
import { SegmentedEventHistoryStore } from "./segmented-event-history.js";
import type { SessionTimelineEntry } from "./session-history.js";

function entry(index: number, chunk = `输出-${index}`): SessionTimelineEntry {
  const message: ServerMessage = {
    type: "session-output",
    sessionId: "session/1",
    timestamp: new Date(Date.UTC(2026, 6, 11, 0, 0, index)).toISOString(),
    payload: {
      sessionId: "session/1",
      stream: "stdout",
      chunk,
      format: "text",
    },
  };
  return { message };
}

function entryAt(timestamp: string, chunk: string): SessionTimelineEntry {
  const message: ServerMessage = {
    type: "session-output",
    sessionId: "session/1",
    timestamp,
    payload: {
      sessionId: "session/1",
      stream: "stdout",
      chunk,
      format: "text",
    },
  };
  return { message };
}

function listJsonl(directoryPath: string): string[] {
  if (!fs.existsSync(directoryPath)) {
    return [];
  }
  return fs
    .readdirSync(directoryPath)
    .filter((name) => name.endsWith(".jsonl"))
    .sort();
}

test("分段写入保留最新活动段并异步移动最旧段", async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "rcoding-segments-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const store = new SegmentedEventHistoryStore(dataDir, {
    segmentMaxBytes: 260,
    activeSegmentLimit: 2,
  });

  for (let index = 0; index < 6; index += 1) {
    store.append("session/1", entry(index, "x".repeat(90)));
  }
  await store.flush("session/1");
  await store.flushMaintenance();

  const encoded = encodeURIComponent("session/1");
  const activeDir = path.join(dataDir, "events", encoded);
  const backupDir = path.join(dataDir, "events-backup", encoded);
  assert.equal(listJsonl(activeDir).length, 2);
  assert.ok(listJsonl(backupDir).length >= 1);
  assert.deepEqual(
    store
      .loadRecentEntries("session/1", 10)
      .map((item) => item.message.timestamp),
    [4, 5].map((index) =>
      new Date(Date.UTC(2026, 6, 11, 0, 0, index)).toISOString(),
    ),
  );
  await store.close();
});

test("超过段上限的单条事件保持完整并独占分段", async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "rcoding-large-event-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const store = new SegmentedEventHistoryStore(dataDir, {
    segmentMaxBytes: 256,
    activeSegmentLimit: 5,
  });
  const largeChunk = "长".repeat(1_000);

  store.append("session/1", entry(1, largeChunk));
  store.append("session/1", entry(2, "tail"));
  await store.flush("session/1");

  const recent = store.loadRecentEntries("session/1", 10);
  assert.equal(recent.length, 2);
  assert.equal(
    (recent[0]?.message.payload as { chunk?: string }).chunk,
    largeChunk,
  );
  const activeDir = path.join(
    dataDir,
    "events",
    encodeURIComponent("session/1"),
  );
  assert.equal(listJsonl(activeDir).length, 2);
  await store.close();
});

test("latest 和 after 保持活动窗口，before 可继续分页到备份段", async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "rcoding-page-segments-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const store = new SegmentedEventHistoryStore(dataDir, {
    segmentMaxBytes: 210,
    activeSegmentLimit: 3,
  });

  for (let index = 0; index < 7; index += 1) {
    store.append("session/1", entry(index, "x".repeat(48)));
  }
  await store.flush("session/1");
  await store.flushMaintenance();

  const timestamps = Array.from({ length: 7 }, (_, index) =>
    new Date(Date.UTC(2026, 6, 11, 0, 0, index)).toISOString(),
  );
  assert.deepEqual(
    store.loadRecentEntries("session/1", 2).map((item) => item.message.timestamp),
    timestamps.slice(-2),
  );
  assert.deepEqual(
    store
      .loadRecentEntriesBefore("session/1", 2, timestamps[6]!)
      .map((item) => item.message.timestamp),
    timestamps.slice(4, 6),
  );
  assert.deepEqual(
    store
      .loadRecentEntriesAfter("session/1", 10, timestamps[4]!)
      .map((item) => item.message.timestamp),
    timestamps.slice(5),
  );
  assert.equal(
    store
      .loadRecentEntriesBefore("session/1", 10, timestamps[2]!)
      .some((item) => item.message.timestamp === timestamps[0]),
    true,
  );
  assert.equal(store.hasArchivedHistory("session/1"), true);
  await store.close();
});

test("before 分页不会在条数边界拆开同一毫秒事件组", async (t) => {
  const dataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "rcoding-page-timestamp-boundary-"),
  );
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const store = new SegmentedEventHistoryStore(dataDir, {
    segmentMaxBytes: 320,
    activeSegmentLimit: 3,
  });
  const olderTimestamp = "2026-07-11T00:00:00.000Z";
  const boundaryTimestamp = "2026-07-11T00:00:01.000Z";
  const newerTimestamp = "2026-07-11T00:00:02.000Z";

  store.append("session/1", entryAt(olderTimestamp, "older"));
  for (let index = 0; index < 10; index += 1) {
    store.append(
      "session/1",
      entryAt(boundaryTimestamp, `boundary-${index}`),
    );
  }
  for (let index = 0; index < 4; index += 1) {
    store.append("session/1", entryAt(newerTimestamp, `newer-${index}`));
  }
  await store.flush("session/1");
  await store.flushMaintenance();

  const recent = store.loadRecentEntriesBefore(
    "session/1",
    5,
    "2026-07-11T00:00:03.000Z",
  );

  assert.equal(recent.length, 14);
  assert.equal(
    recent.filter((item) => item.message.timestamp === boundaryTimestamp)
      .length,
    10,
  );
  assert.equal(
    recent.some((item) => item.message.timestamp === olderTimestamp),
    false,
  );
  await store.close();
});

test("latest 与 after 同样保留最老入选时间戳的完整事件组", async (t) => {
  const dataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "rcoding-page-active-timestamp-boundary-"),
  );
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const store = new SegmentedEventHistoryStore(dataDir, {
    segmentMaxBytes: 320,
    activeSegmentLimit: 100,
  });
  const olderTimestamp = "2026-07-11T00:00:00.000Z";
  const boundaryTimestamp = "2026-07-11T00:00:01.000Z";
  const newerTimestamp = "2026-07-11T00:00:02.000Z";

  store.append("session/1", entryAt(olderTimestamp, "older"));
  for (let index = 0; index < 10; index += 1) {
    store.append(
      "session/1",
      entryAt(boundaryTimestamp, `boundary-${index}`),
    );
  }
  for (let index = 0; index < 4; index += 1) {
    store.append("session/1", entryAt(newerTimestamp, `newer-${index}`));
  }
  await store.flush("session/1");

  const latest = store.loadRecentEntries("session/1", 5);
  const after = store.loadRecentEntriesAfter(
    "session/1",
    5,
    olderTimestamp,
  );

  assert.equal(latest.length, 14);
  assert.equal(after.length, 14);
  assert.equal(
    latest.filter((item) => item.message.timestamp === boundaryTimestamp)
      .length,
    10,
  );
  assert.deepEqual(
    after.map((item) => item.message.timestamp),
    latest.map((item) => item.message.timestamp),
  );
  await store.close();
});

test("备份历史探测只接受可分页的合法文件", (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "rcoding-archive-probe-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const store = new SegmentedEventHistoryStore(dataDir);
  const backupDir = path.join(
    dataDir,
    "events-backup",
    encodeURIComponent("session/1"),
  );
  fs.mkdirSync(backupDir, { recursive: true });
  fs.writeFileSync(path.join(backupDir, "notes.txt"), "ignored", "utf8");
  fs.writeFileSync(path.join(backupDir, "legacy-invalid.jsonl"), "ignored", "utf8");
  assert.equal(store.hasArchivedHistory("session/1"), false);

  fs.writeFileSync(path.join(backupDir, "legacy.jsonl"), "", "utf8");
  assert.equal(store.hasArchivedHistory("session/1"), true);
});

test("before 可继续分页到迁移归档的旧单文件", async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "rcoding-page-legacy-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const store = new SegmentedEventHistoryStore(dataDir, {
    segmentMaxBytes: 260,
    activeSegmentLimit: 3,
  });

  store.append("session/1", entry(4));
  store.append("session/1", entry(5));
  await store.flush("session/1");

  const backupDir = path.join(
    dataDir,
    "events-backup",
    encodeURIComponent("session/1"),
  );
  fs.mkdirSync(backupDir, { recursive: true });
  fs.writeFileSync(
    path.join(backupDir, "legacy.jsonl"),
    `${JSON.stringify(entry(0))}\n${JSON.stringify(entry(1))}\n{broken\n`,
    "utf8",
  );
  fs.writeFileSync(
    path.join(backupDir, "legacy-1720000000000.jsonl"),
    `${JSON.stringify(entry(2))}\n${JSON.stringify(entry(3))}\n`,
    "utf8",
  );
  fs.writeFileSync(
    path.join(backupDir, "legacy-invalid.jsonl"),
    `${JSON.stringify(entry(99))}\n`,
    "utf8",
  );

  const timestamps = Array.from({ length: 6 }, (_, index) =>
    new Date(Date.UTC(2026, 6, 11, 0, 0, index)).toISOString(),
  );
  assert.deepEqual(
    store
      .loadRecentEntriesBefore("session/1", 10, timestamps[5]!)
      .map((item) => item.message.timestamp),
    timestamps.slice(0, 5),
  );
  assert.deepEqual(
    store
      .loadRecentEntries("session/1", 10)
      .map((item) => item.message.timestamp),
    timestamps.slice(4),
  );
  await store.close();
});

test("旧单文件分页按块倒序读取而不是整文件载入", async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "rcoding-page-chunked-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const store = new SegmentedEventHistoryStore(dataDir);
  store.append("session/1", entry(100));
  await store.flush("session/1");

  const backupDir = path.join(
    dataDir,
    "events-backup",
    encodeURIComponent("session/1"),
  );
  fs.mkdirSync(backupDir, { recursive: true });
  const legacyPath = path.join(backupDir, "legacy.jsonl");
  const legacyLines = Array.from({ length: 2_000 }, (_, index) =>
    JSON.stringify(entry(index, "x".repeat(1_024))),
  );
  fs.writeFileSync(legacyPath, `${legacyLines.join("\n")}\n`, "utf8");

  const originalReadFileSync = fs.readFileSync;
  fs.readFileSync = ((filePath: fs.PathOrFileDescriptor, ...args: unknown[]) => {
    if (filePath === legacyPath) {
      throw new Error("legacy history must not be loaded as a whole file");
    }
    return originalReadFileSync.call(fs, filePath, ...args);
  }) as typeof fs.readFileSync;
  t.after(() => {
    fs.readFileSync = originalReadFileSync;
  });

  assert.deepEqual(
    store
      .loadRecentEntriesBefore(
        "session/1",
        3,
        new Date(Date.UTC(2026, 6, 11, 0, 0, 100)).toISOString(),
      )
      .map((item) => item.message.timestamp),
    [97, 98, 99].map((index) =>
      new Date(Date.UTC(2026, 6, 11, 0, 0, index)).toISOString(),
    ),
  );
  await store.close();
});

test("清单损坏时仍可从合法分段恢复读取", async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "rcoding-manifest-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const store = new SegmentedEventHistoryStore(dataDir);
  store.append("session/1", entry(1));
  store.append("session/1", entry(2));
  await store.close();
  const sessionDir = path.join(
    dataDir,
    "events",
    encodeURIComponent("session/1"),
  );
  fs.writeFileSync(path.join(sessionDir, "manifest.json"), "{broken", "utf8");

  const recovered = new SegmentedEventHistoryStore(dataDir);
  assert.equal(recovered.loadRecentEntries("session/1", 10).length, 2);
  await recovered.close();
});

test("备份移动失败不会阻塞追加且后续可重试恢复", async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "rcoding-backup-fail-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const errors = <String>[];
  const store = new SegmentedEventHistoryStore(dataDir, {
    segmentMaxBytes: 240,
    activeSegmentLimit: 2,
    onError: (_, context) => errors.push(context),
  });
  const backupRoot = path.join(dataDir, "events-backup");
  fs.rmSync(backupRoot, { recursive: true, force: true });
  fs.writeFileSync(backupRoot, "blocked", "utf8");

  for (let index = 0; index < 5; index += 1) {
    store.append("session/1", entry(index, "x".repeat(80)));
  }
  await store.flush("session/1");
  await store.flushMaintenance();
  assert.ok(errors.length > 0);
  assert.equal(store.loadRecentEntries("session/1", 1).length, 1);

  fs.rmSync(backupRoot, { force: true });
  fs.mkdirSync(backupRoot, { recursive: true });
  store.append("session/1", entry(6, "x".repeat(80)));
  await store.flush("session/1");
  await store.flushMaintenance();
  const activeDir = path.join(
    dataDir,
    "events",
    encodeURIComponent("session/1"),
  );
  assert.equal(listJsonl(activeDir).length, 2);
  await store.close();
});
