import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { buildConsoleSummary } from "../dist/console-summary.js";
import { buildConsoleUsageAnalytics } from "../dist/console-usage-analytics.js";
import { buildGroupedImportCatalog, buildImportableThreadGroups } from "../dist/importable-thread-groups.js";
import { gzipSync } from "node:zlib";

const SESSION_COUNTS = [1_000, 10_000];
const STRINGIFY_WARMUPS = 3;
const STRINGIFY_SAMPLES = 20;
const MINIMUM_REDUCTION_PERCENT = 80;
const NOW = new Date("2026-08-26T04:00:00.000Z");

const config = {
  gatewayName: "rCoding",
  gatewayVersion: "benchmark",
  allowedFilesystemRoots: ["/data"],
  codexCommandDisplay: "codex",
  codexAppServerPort: 8899,
  claudeCommand: "claude",
  claudePermissionMode: "default",
  authUsername: "benchmark-admin",
  authPasswordGenerated: false,
  authTokenGenerated: false,
};

const modelCatalog = {
  providers: [
    {
      provider: "codex",
      label: "Codex",
      models: ["gpt-5.4", "gpt-5.5", "gpt-5.6"].map((id) => ({
        id,
        label: id,
        source: "benchmark",
        supportedReasoningEfforts: ["medium", "high"],
        supportedServiceTiers: ["fast"],
      })),
    },
  ],
};

function percentile(values, ratio) {
  const sorted = values.toSorted((left, right) => left - right);
  const index = Math.max(
    0,
    Math.min(sorted.length - 1, Math.ceil(sorted.length * ratio) - 1),
  );
  return sorted[index] ?? 0;
}

function roundMilliseconds(value) {
  return Math.round(value * 1_000) / 1_000;
}

function buildFixture(sessionCount) {
  const sessions = [];
  const usageSessions = {};
  const statuses = ["completed", "running", "failed", "cancelled"];
  const models = ["gpt-5.4", "gpt-5.5", "gpt-5.6"];

  for (let index = 0; index < sessionCount; index += 1) {
    const id = `benchmark-session-${String(index).padStart(5, "0")}`;
    const status = statuses[index % statuses.length];
    const updatedAt = new Date(NOW.getTime() - index * 1_000).toISOString();
    const totalTokens = 8_000 + (index % 200) * 250;
    sessions.push({
      id,
      provider: "codex",
      title: `性能基准会话 ${index}`,
      latestPrompt: `检查 Console 汇总载荷 ${index}`,
      workspacePath: `/data/benchmark-workspace-${index % 40}`,
      status,
      canResume: status === "completed",
      resumeStatus: status === "completed" ? "resumable" : undefined,
      command: "codex",
      args: [],
      prompt: `检查 Console 汇总载荷 ${index}`,
      modelLabel: models[index % models.length],
      reasoningEffort: index % 2 === 0 ? "medium" : "high",
      createdAt: new Date(NOW.getTime() - (index + 1) * 60_000).toISOString(),
      lastUpdatedAt: updatedAt,
    });
    usageSessions[id] = {
      sessionId: id,
      totalTokens,
      lastTokens: Math.round(totalTokens / 10),
      rawTotalTokens: totalTokens,
      rawLastTokens: Math.round(totalTokens / 10),
      updatedAt,
    };
  }

  return {
    sessions,
    usageLedgerSnapshot: {
      version: 3,
      sessions: usageSessions,
      hourlyBuckets: {},
      rawHourlyBuckets: {},
      updatedAt: NOW.toISOString(),
    },
  };
}

function buildSummary(fixture, includeSessionRows, compact = false) {
  return buildConsoleSummary({
    config,
    now: NOW,
    sessions: fixture.sessions,
    listApprovals: () => [],
    listInputRequests: () => [],
    approvalRules: [],
    usageLedgerSummary: {
      totalTokens: 0,
      sevenDayTokens: 0,
      todayTokens: 0,
      lastHourTokens: 0,
      peakHourlyTokens: 0,
      points: [],
    },
    usageLedgerSnapshot: fixture.usageLedgerSnapshot,
    modelCatalog,
    providerDiagnostics: {
      codex: { enabled: true, command: "codex", appServerPort: 8899 },
      claudeCode: { enabled: false },
    },
    updateSourceUrl: "",
    gatewayUpdate: null,
    appCompatibility: null,
    includeSessionRows,
  }, compact);
}

function bytes(value) {
  const json = JSON.stringify(value);
  return { raw: Buffer.byteLength(json), gzip: gzipSync(json).length };
}

function benchmarkStringify(value) {
  for (let index = 0; index < STRINGIFY_WARMUPS; index += 1) {
    JSON.stringify(value);
  }
  const samples = [];
  for (let index = 0; index < STRINGIFY_SAMPLES; index += 1) {
    const startedAt = performance.now();
    JSON.stringify(value);
    samples.push(performance.now() - startedAt);
  }
  return {
    p50Ms: roundMilliseconds(percentile(samples, 0.5)),
    p95Ms: roundMilliseconds(percentile(samples, 0.95)),
  };
}

const results = [];
for (const sessionCount of SESSION_COUNTS) {
  const fixture = buildFixture(sessionCount);
  const defaultSummary = buildSummary(fixture, true);
  const compactSummary = buildSummary(fixture, false);
  const defaultJson = JSON.stringify(defaultSummary);
  const compactJson = JSON.stringify(compactSummary);
  const defaultBytes = Buffer.byteLength(defaultJson);
  const compactBytes = Buffer.byteLength(compactJson);
  const reductionPercent = ((defaultBytes - compactBytes) / defaultBytes) * 100;
  const view = buildSummary(fixture, false, true);
  const usageInput = { ...fixture, period: "7d", now: NOW };
  const threads = fixture.sessions.map((s) => ({
    id: s.id, provider: s.provider, title: s.title, preview: s.latestPrompt, workspacePath: s.workspacePath,
    createdAt: s.createdAt, updatedAt: s.lastUpdatedAt, hasReplayableHistory: true,
  }));
  const negotiated = {
    summary: [bytes(compactSummary), bytes(view)],
    usage: [bytes(buildConsoleUsageAnalytics(usageInput)), bytes(buildConsoleUsageAnalytics(usageInput, true))],
    imports: [bytes(buildImportableThreadGroups(threads)), bytes(buildGroupedImportCatalog(threads))],
  };
  for (const [before, after] of Object.values(negotiated)) {
    assert.ok(after.raw < before.raw && after.gzip < before.gzip);
  }

  assert.equal(defaultSummary.sessions?.length, sessionCount);
  assert.equal("sessions" in compactSummary, false);
  assert.deepEqual(compactSummary.counts, defaultSummary.counts);
  assert.deepEqual(compactSummary.usageRankings, defaultSummary.usageRankings);
  assert.ok(
    reductionPercent >= MINIMUM_REDUCTION_PERCENT,
    `${sessionCount} 会话紧凑载荷只减少 ${reductionPercent.toFixed(2)}%`,
  );

  results.push({
    sessionCount,
    negotiated,
    defaultBytes,
    compactBytes,
    reductionPercent: Math.round(reductionPercent * 100) / 100,
    stringify: {
      default: benchmarkStringify(defaultSummary),
      compact: benchmarkStringify(compactSummary),
    },
    rssBytes: process.memoryUsage().rss,
    peakRssBytes: process.resourceUsage().maxRSS * 1_024,
  });
}

console.log(
  JSON.stringify(
    {
      stringifyWarmups: STRINGIFY_WARMUPS,
      stringifySamples: STRINGIFY_SAMPLES,
      minimumReductionPercent: MINIMUM_REDUCTION_PERCENT,
      results,
    },
    null,
    2,
  ),
);
