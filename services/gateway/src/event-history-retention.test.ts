import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import test from "node:test";
import {
  selectEventHistoryRetentionCandidates,
  type EventHistoryArchiveFile,
} from "./event-history-retention.js";
import { SegmentedEventHistoryStore } from "./segmented-event-history.js";

const DAY_MS = 24 * 60 * 60 * 1_000;
const NOW_MS = Date.UTC(2026, 7, 26, 0, 0, 0);

function archiveFile(
  sessionId: string,
  sequence: number,
  sizeBytes: number,
  modifiedAtMs: number,
): EventHistoryArchiveFile {
  const fileName = `${String(sequence).padStart(12, "0")}.jsonl`;
  return {
    sessionId,
    fileName,
    filePath: path.join("/backup", encodeURIComponent(sessionId), fileName),
    sizeBytes,
    modifiedAtMs,
  };
}

test("保留候选按过期、单会话和全局容量依次选择且保护每会话最新段", () => {
  const files = [
    archiveFile("expired", 1, 100, NOW_MS - 120 * DAY_MS),
    archiveFile("expired", 2, 100, NOW_MS - DAY_MS),
    archiveFile("session-limit", 1, 100, NOW_MS - 5 * DAY_MS),
    archiveFile("session-limit", 2, 100, NOW_MS - 4 * DAY_MS),
    archiveFile("session-limit", 3, 100, NOW_MS - 3 * DAY_MS),
    archiveFile("global-limit", 1, 100, NOW_MS - 2 * DAY_MS),
    archiveFile("global-limit", 2, 100, NOW_MS - DAY_MS),
  ];

  const result = selectEventHistoryRetentionCandidates(
    files,
    {
      retentionDays: 90,
      maxBackupBytesPerSession: 220,
      maxBackupBytes: 400,
    },
    NOW_MS,
  );

  assert.deepEqual(
    result.candidates.map((candidate) => [
      candidate.sessionId,
      candidate.fileName,
      candidate.reason,
    ]),
    [
      ["expired", "000000000001.jsonl", "expired"],
      ["session-limit", "000000000001.jsonl", "session-capacity"],
      ["session-limit", "000000000002.jsonl", "global-capacity"],
    ],
  );
  assert.equal(result.totalBytes, 700);
  assert.equal(result.candidateBytes, 300);
  assert.equal(result.remainingBytes, 400);
  assert.deepEqual(result.reasonTotals, {
    expired: { fileCount: 1, bytes: 100 },
    "session-capacity": { fileCount: 1, bytes: 100 },
    "global-capacity": { fileCount: 1, bytes: 100 },
  });
  assert.ok(
    result.candidates.every((candidate) => candidate.fileName !== "000000000003.jsonl"),
  );
});

test("值为零的限制被视为关闭且重复路径只统计一次", () => {
  const duplicate = archiveFile("session-a", 1, 100, NOW_MS - 500 * DAY_MS);
  const latest = archiveFile("session-a", 2, 100, NOW_MS - DAY_MS);
  const result = selectEventHistoryRetentionCandidates(
    [duplicate, duplicate, latest],
    {
      retentionDays: 0,
      maxBackupBytesPerSession: 0,
      maxBackupBytes: 0,
    },
    NOW_MS,
  );

  assert.equal(result.fileCount, 2);
  assert.equal(result.totalBytes, 200);
  assert.deepEqual(result.candidates, []);
});

test("10,000 个归档段审计保持有界并稳定保留每会话最新段", () => {
  const files = Array.from({ length: 10_000 }, (_, index) => {
    const sessionIndex = Math.floor(index / 100);
    return archiveFile(
      `session-${sessionIndex}`,
      index % 100,
      4_096,
      NOW_MS - (100 - (index % 100)) * DAY_MS,
    );
  });
  const startedAt = performance.now();
  const result = selectEventHistoryRetentionCandidates(
    files,
    {
      retentionDays: 30,
      maxBackupBytesPerSession: 256 * 1_024,
      maxBackupBytes: 16 * 1_024 * 1_024,
    },
    NOW_MS,
  );
  const elapsedMs = performance.now() - startedAt;

  assert.equal(result.fileCount, 10_000);
  assert.equal(result.sessionCount, 100);
  assert.ok(result.candidates.length > 0);
  assert.ok(result.remainingBytes <= 16 * 1_024 * 1_024);
  assert.ok(elapsedMs < 2_000, `审计耗时 ${elapsedMs.toFixed(1)}ms 超出边界`);
  for (let sessionIndex = 0; sessionIndex < 100; sessionIndex += 1) {
    assert.ok(
      !result.candidates.some(
        (candidate) =>
          candidate.sessionId === `session-${sessionIndex}`
          && candidate.fileName === "000000000099.jsonl",
      ),
    );
  }
});

test("Store 默认 dry-run 只返回候选，显式执行才删除归档文件", async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "rcoding-retention-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const backupDir = path.join(
    dataDir,
    "events-backup",
    encodeURIComponent("session/1"),
  );
  fs.mkdirSync(backupDir, { recursive: true });
  const oldPath = path.join(backupDir, "000000000001.jsonl");
  const latestPath = path.join(backupDir, "000000000002.jsonl");
  fs.writeFileSync(oldPath, "old\n", "utf8");
  fs.writeFileSync(latestPath, "latest\n", "utf8");
  fs.utimesSync(oldPath, new Date(NOW_MS - 120 * DAY_MS), new Date(NOW_MS - 120 * DAY_MS));
  fs.utimesSync(latestPath, new Date(NOW_MS - DAY_MS), new Date(NOW_MS - DAY_MS));

  const store = new SegmentedEventHistoryStore(dataDir, {
    retentionPolicy: {
      retentionDays: 90,
      maxBackupBytes: 0,
      maxBackupBytesPerSession: 0,
    },
  });
  t.after(() => store.close());

  const audit = await store.applyRetention({ nowMs: NOW_MS });
  assert.equal(audit.executed, false);
  assert.equal(audit.candidates.length, 1);
  assert.equal(audit.deletedFileCount, 0);
  assert.equal(fs.existsSync(oldPath), true);

  const applied = await store.applyRetention({ execute: true, nowMs: NOW_MS });
  assert.equal(applied.executed, true);
  assert.equal(applied.deletedFileCount, 1);
  assert.equal(applied.deletedBytes, Buffer.byteLength("old\n"));
  assert.equal(fs.existsSync(oldPath), false);
  assert.equal(fs.existsSync(latestPath), true);
});
