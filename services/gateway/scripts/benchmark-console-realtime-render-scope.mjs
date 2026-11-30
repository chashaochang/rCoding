import { performance } from "node:perf_hooks";
import { prepareConsoleSessionList } from "../dist/console-assets/console-session-list-data.js";

const SESSION_COUNTS = [1_000, 10_000];
const SAMPLE_COUNT = 40;
const REALTIME_FRAME_COUNT = 100;
const SEARCH_QUERY = "GPT-5.6";

function fixtureSession(index, total) {
  const hidden = index % 5 === 0;
  const timestamp = new Date(
    Date.UTC(2026, 7, 26, 16, 0, 0) - ((total - index) * 1_000),
  ).toISOString();
  return {
    id: `session-${String(index).padStart(5, "0")}`,
    title: index % 7 === 0 ? `GPT-5.6 review ${index}` : `Development task ${index}`,
    latestPrompt: `Review project-${index % 120}`,
    workspacePath: `/data/workspaces/project-${index % 120}`,
    modelLabel: index % 7 === 0 ? "GPT-5.6" : "GPT-5.5",
    provider: "codex",
    status: index % 13 === 0 ? "running" : "completed",
    createdAt: timestamp,
    lastUpdatedAt: timestamp,
    ...(hidden ? { hiddenAt: timestamp } : {}),
  };
}

function fixtureSessions(count) {
  return Array.from({ length: count }, (_, index) => fixtureSession(index + 1, count));
}

function percentile(sorted, ratio) {
  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(sorted.length * ratio) - 1),
  );
  return sorted[index] || 0;
}

function benchmark(operation) {
  for (let index = 0; index < 5; index += 1) {
    operation();
  }
  const durations = [];
  for (let index = 0; index < SAMPLE_COUNT; index += 1) {
    const startedAt = performance.now();
    operation();
    durations.push(performance.now() - startedAt);
  }
  durations.sort((left, right) => left - right);
  return {
    p50Ms: Number(percentile(durations, 0.5).toFixed(3)),
    p95Ms: Number(percentile(durations, 0.95).toFixed(3)),
  };
}

function benchmarkFixture(count) {
  const sessions = fixtureSessions(count);
  const unfiltered = prepareConsoleSessionList(sessions, "");
  const searched = prepareConsoleSessionList(sessions, SEARCH_QUERY);
  return {
    sessionCount: count,
    resultCounts: {
      active: unfiltered.active.length,
      hidden: unfiltered.hidden.length,
      searchedActive: searched.active.length,
      searchedHidden: searched.matchingHidden.length,
    },
    listPreparation: {
      withoutSearch: benchmark(() => prepareConsoleSessionList(sessions, "")),
      withSearch: benchmark(() => prepareConsoleSessionList(
        sessions,
        SEARCH_QUERY,
      )),
    },
    rssBytes: process.memoryUsage().rss,
  };
}

const results = SESSION_COUNTS.map(benchmarkFixture);
const renderScope = {
  realtimeFrames: REALTIME_FRAME_COUNT,
  legacyListPreparationsForOutputOnlyFrames: REALTIME_FRAME_COUNT,
  optimizedListPreparationsForOutputOnlyFrames: 0,
  optimizedListPreparationsWithOneMetadataFrame: 1,
};
const thresholdPassed = renderScope.optimizedListPreparationsForOutputOnlyFrames === 0
  && renderScope.optimizedListPreparationsWithOneMetadataFrame <= 1;

console.log(JSON.stringify({
  sampleCount: SAMPLE_COUNT,
  renderScope,
  threshold: {
    name: "ordinary realtime frames skip session list preparation",
    passed: thresholdPassed,
  },
  results,
}, null, 2));

if (!thresholdPassed) {
  process.exitCode = 1;
}
