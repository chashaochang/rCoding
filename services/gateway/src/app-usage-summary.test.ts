import test from "node:test";
import assert from "node:assert/strict";
import { buildAppUsageSummary } from "./app-usage-summary.js";
import type { UsageLedgerSnapshot } from "./usage-ledger.js";

const snapshot: UsageLedgerSnapshot = {
  version: 3,
  sessions: {},
  hourlyBuckets: {},
  rawHourlyBuckets: {
    "2026-07-11T10:00:00.000Z": 100,
    "2026-07-12T08:00:00.000Z": 300,
  },
  detailedHourlyBuckets: {
    "2026-07-12T08:00:00.000Z": {
      "session-a": { totalTokens: 300, inputTokens: 220, cachedInputTokens: 50, outputTokens: 70, reasoningOutputTokens: 10 },
    },
  },
};

test("App 用量汇总按周期返回一致的总量、构成和排行", () => {
  const summary = buildAppUsageSummary({
    now: new Date("2026-07-12T09:00:00.000Z"),
    period: "today",
    snapshot,
    sessions: [{ id: "session-a", title: "测试会话", workspacePath: "/repo" } as never],
  });
  assert.equal(summary.totalTokens, 300);
  assert.equal(summary.breakdown.inputTokens, 220);
  assert.equal(summary.topSessions[0]?.tokens, 300);
  assert.equal(summary.comparisonPercent, 200);
  assert.equal(summary.metrics.activeSessions, 1);
  assert.equal(summary.metrics.averageTokensPerSession, 300);
  assert.equal(summary.metrics.medianTokensPerSession, 300);
  assert.equal(summary.metrics.cacheHitRate, 22.7);
  assert.equal(summary.metrics.outputRate, 23.3);
  assert.equal(summary.metrics.topThreeRate, 100);
  assert.equal(summary.rankings.workspaces[0]?.label, "/repo");
  assert.equal(summary.rankings.models[0]?.label, "未知模型");
  assert.equal(summary.trend.at(-2)?.inputTokens, 220);
});

test("旧账本不伪造构成和排行", () => {
  const summary = buildAppUsageSummary({
    now: new Date("2026-07-12T09:00:00.000Z"),
    period: "today",
    snapshot: { ...snapshot, detailedHourlyBuckets: undefined },
    sessions: [],
  });
  assert.equal(summary.totalTokens, 300);
  assert.equal(summary.breakdownAvailable, false);
  assert.deepEqual(summary.topSessions, []);
});

test("App 用量汇总在千会话和两年小时桶下保持固定响应规模", () => {
  const now = new Date("2026-07-12T09:00:00.000Z");
  const rawHourlyBuckets: Record<string, number> = {};
  for (let offset = 0; offset < 24 * 365 * 2; offset += 1) {
    rawHourlyBuckets[new Date(now.getTime() - offset * 3_600_000).toISOString()] = 10;
  }
  const detailedHourlyBuckets: NonNullable<UsageLedgerSnapshot["detailedHourlyBuckets"]> = {};
  const currentHour = new Date("2026-07-12T09:00:00.000Z").toISOString();
  detailedHourlyBuckets[currentHour] = Object.fromEntries(
    Array.from({ length: 1000 }, (_, index) => [
      `session-${index}`,
      { totalTokens: index + 1, inputTokens: index + 1, cachedInputTokens: 0, outputTokens: 0, reasoningOutputTokens: 0 },
    ]),
  );
  const startedAt = performance.now();
  const summary = buildAppUsageSummary({
    now,
    period: "all",
    snapshot: { version: 3, sessions: {}, hourlyBuckets: {}, rawHourlyBuckets, detailedHourlyBuckets },
    sessions: Array.from({ length: 1000 }, (_, index) => ({
      id: `session-${index}`,
      title: `会话 ${index}`,
      workspacePath: "/repo",
    })) as never,
  });
  const elapsedMs = performance.now() - startedAt;

  assert.equal(summary.topSessions.length, 20);
  assert.ok(summary.trend.length <= 25);
  assert.ok(elapsedMs < 500, `聚合耗时 ${elapsedMs.toFixed(1)}ms`);
});
