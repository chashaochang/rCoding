import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { SegmentedEventHistoryStore } from "../dist/segmented-event-history.js";

const dataDir = fs.mkdtempSync(
  path.join(os.tmpdir(), "rcoding-session-history-benchmark-"),
);
const sessionId = "benchmark-session";
const eventCount = 12_000;
const payloadBytes = 2_048;
const enqueueLatencies = [];

try {
  const store = new SegmentedEventHistoryStore(dataDir);
  const flushStartedAt = performance.now();
  for (let index = 0; index < eventCount; index += 1) {
    const startedAt = performance.now();
    store.append(sessionId, {
      message: {
        type: "session-output",
        sessionId,
        timestamp: new Date(Date.UTC(2026, 6, 11, 0, 0, 0, index)).toISOString(),
        payload: {
          sessionId,
          stream: "stdout",
          chunk: `${String(index).padStart(6, "0")}:${"x".repeat(payloadBytes)}`,
          format: "text",
        },
      },
    });
    enqueueLatencies.push(performance.now() - startedAt);
  }
  const enqueuedAt = performance.now();
  await store.flush(sessionId);
  await store.flushMaintenance();
  const flushedAt = performance.now();

  const latestStartedAt = performance.now();
  const latest = store.loadRecentEntries(sessionId, 200);
  const latestMs = performance.now() - latestStartedAt;
  const oldestCursor = latest[0]?.message.timestamp ?? "";
  const beforeStartedAt = performance.now();
  const before = store.loadRecentEntriesBefore(sessionId, 200, oldestCursor);
  const beforeMs = performance.now() - beforeStartedAt;

  const activeDir = path.join(
    dataDir,
    "events",
    encodeURIComponent(sessionId),
  );
  const activeBytes = fs
    .readdirSync(activeDir)
    .filter((name) => name.endsWith(".jsonl"))
    .reduce(
      (total, name) => total + fs.statSync(path.join(activeDir, name)).size,
      0,
    );
  const sortedLatencies = enqueueLatencies.toSorted((left, right) => left - right);
  const percentile = (ratio) =>
    sortedLatencies[
      Math.min(sortedLatencies.length - 1, Math.floor(sortedLatencies.length * ratio))
    ] ?? 0;

  console.log(
    JSON.stringify(
      {
        eventCount,
        payloadBytes,
        activeBytes,
        activeSegments: fs
          .readdirSync(activeDir)
          .filter((name) => name.endsWith(".jsonl")).length,
        enqueueMs: {
          total: enqueuedAt - flushStartedAt,
          p50: percentile(0.5),
          p95: percentile(0.95),
          p99: percentile(0.99),
        },
        flushMs: flushedAt - enqueuedAt,
        latest200Ms: latestMs,
        before200Ms: beforeMs,
        latestCount: latest.length,
        beforeCount: before.length,
        peakRssBytes: process.resourceUsage().maxRSS * 1024,
      },
      null,
      2,
    ),
  );
  await store.close();
} finally {
  fs.rmSync(dataDir, { recursive: true, force: true });
}
