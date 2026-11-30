import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { mergeConsoleSessionUpdates } from "../dist/console-assets/console-live-sync.js";

const SESSION_COUNTS = [1_000, 10_000];
const WARMUP_RUNS = 3;
const SAMPLE_RUNS = 20;
const MINIMUM_10K_P95_SPEEDUP = 10;

function validSession(item) {
  return item && typeof item.id === "string" && item.id.trim();
}

function legacyMergeConsoleSessionUpdates(currentSessions, updates) {
  const nextById = new Map(
    (Array.isArray(currentSessions) ? currentSessions : [])
      .filter(validSession)
      .map((session) => [session.id, session]),
  );
  const newIds = [];
  for (const update of Array.isArray(updates) ? updates : []) {
    if (!validSession(update)) {
      continue;
    }
    if (!nextById.has(update.id)) {
      newIds.push(update.id);
    }
    nextById.set(update.id, {
      ...(nextById.get(update.id) || {}),
      ...update,
    });
  }
  const existingIds = (Array.isArray(currentSessions) ? currentSessions : [])
    .filter(validSession)
    .map((session) => session.id);
  return [...newIds, ...existingIds]
    .filter((id, index, ids) => ids.indexOf(id) === index)
    .map((id) => nextById.get(id));
}

function percentile(values, ratio) {
  const sorted = values.toSorted((left, right) => left - right);
  const index = Math.max(
    0,
    Math.min(sorted.length - 1, Math.ceil(sorted.length * ratio) - 1),
  );
  return sorted[index] ?? 0;
}

function round(value, digits = 3) {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

function fixture(sessionCount) {
  const sessions = Array.from({ length: sessionCount }, (_, index) => ({
    id: `session-${String(index).padStart(5, "0")}`,
    status: index % 8 === 0 ? "running" : "completed",
    title: `性能会话 ${index}`,
    localLabel: `本地字段 ${index}`,
  }));
  const existingUpdates = Array.from({ length: 80 }, (_, index) => ({
    id: sessions[sessionCount - 1 - index].id,
    status: "running",
    updateIndex: index,
  }));
  const newUpdates = Array.from({ length: 10 }, (_, index) => ({
    id: `new-session-${index}`,
    status: "starting",
    firstUpdate: index,
  }));
  const repeatedNewUpdates = newUpdates.map((update, index) => ({
    id: update.id,
    status: "running",
    latestUpdate: index,
  }));
  return {
    sessions,
    updates: [...existingUpdates, ...newUpdates, ...repeatedNewUpdates],
  };
}

function measure(merge, sessions, updates) {
  for (let index = 0; index < WARMUP_RUNS; index += 1) {
    merge(sessions, updates);
  }
  const samples = [];
  let result = [];
  for (let index = 0; index < SAMPLE_RUNS; index += 1) {
    const startedAt = performance.now();
    result = merge(sessions, updates);
    samples.push(performance.now() - startedAt);
  }
  return {
    result,
    p50Ms: percentile(samples, 0.5),
    p95Ms: percentile(samples, 0.95),
  };
}

const results = [];
for (const sessionCount of SESSION_COUNTS) {
  const { sessions, updates } = fixture(sessionCount);
  const legacy = measure(
    legacyMergeConsoleSessionUpdates,
    sessions,
    updates,
  );
  const linear = measure(mergeConsoleSessionUpdates, sessions, updates);
  assert.deepEqual(linear.result, legacy.result);

  const p95Speedup = legacy.p95Ms / Math.max(0.000_001, linear.p95Ms);
  if (sessionCount === 10_000) {
    assert.ok(
      p95Speedup >= MINIMUM_10K_P95_SPEEDUP,
      `10,000 会话 P95 仅加速 ${p95Speedup.toFixed(2)}x`,
    );
  }
  results.push({
    sessionCount,
    updateCount: updates.length,
    resultCount: linear.result.length,
    legacy: {
      p50Ms: round(legacy.p50Ms),
      p95Ms: round(legacy.p95Ms),
    },
    linear: {
      p50Ms: round(linear.p50Ms),
      p95Ms: round(linear.p95Ms),
    },
    p95Speedup: round(p95Speedup, 2),
    rssBytes: process.memoryUsage().rss,
    peakRssBytes: process.resourceUsage().maxRSS * 1_024,
  });
}

console.log(
  JSON.stringify(
    {
      warmupRuns: WARMUP_RUNS,
      sampleRuns: SAMPLE_RUNS,
      minimum10kP95Speedup: MINIMUM_10K_P95_SPEEDUP,
      results,
    },
    null,
    2,
  ),
);
