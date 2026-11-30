import { performance } from "node:perf_hooks";
import { buildSessionListPage } from "../dist/session-list-query.js";
import {
  applyConsoleSessionPage,
  beginConsoleSessionPageRequest,
  createConsoleSessionPaginationState,
  projectConsolePaginatedSessions,
} from "../dist/console-assets/console-session-pagination.js";

const SESSION_COUNTS = [1_000, 10_000];
const PAGE_LIMIT = 50;
const SAMPLE_COUNT = 40;
const encoder = new TextEncoder();

function fixtureSession(index, total) {
  const timestamp = new Date(Date.UTC(2026, 7, 26, 12, 0, 0) - ((total - index) * 1_000));
  const hidden = index % 5 === 0;
  const assistant = index % 4 === 0;
  return {
    id: `session-${String(index).padStart(5, "0")}`,
    sessionType: assistant ? "assistant" : "development",
    displayName: `Session ${index}`,
    title: assistant ? `Daily assistant ${index}` : `Development task ${index}`,
    latestPrompt: `Review session ${index} with GPT-5.6`,
    prompt: `Synthetic prompt ${index}`,
    workspacePath: assistant ? "" : `/data/workspaces/project-${index % 120}`,
    provider: "codex",
    modelLabel: "GPT-5.6",
    status: index % 97 === 0
      ? "waiting-approval"
      : index % 13 === 0
        ? "running"
        : "completed",
    canResume: index % 29 === 0,
    pinnedAt: index % 211 === 0 ? timestamp.toISOString() : undefined,
    hiddenAt: hidden ? timestamp.toISOString() : undefined,
    createdAt: timestamp.toISOString(),
    lastUpdatedAt: timestamp.toISOString(),
    lastTurnFinishedAt: timestamp.toISOString(),
  };
}

function buildFixture(count) {
  return Array.from({ length: count }, (_, index) => fixtureSession(index + 1, count));
}

function percentile(sorted, ratio) {
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * ratio) - 1));
  return sorted[index] || 0;
}

function benchmark(operation, samples = SAMPLE_COUNT) {
  for (let index = 0; index < 5; index += 1) {
    operation();
  }
  const durations = [];
  for (let index = 0; index < samples; index += 1) {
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

function jsonBytes(value) {
  return encoder.encode(JSON.stringify(value)).byteLength;
}

function buildFirstPages(sessions) {
  const active = buildSessionListPage(sessions, {
    visibility: "active",
    limit: PAGE_LIMIT,
  });
  const hidden = buildSessionListPage(sessions, {
    visibility: "hidden",
    limit: PAGE_LIMIT,
  });
  return { active, hidden };
}

function benchmarkMergeProjection(activeFirst, activeSecond) {
  return benchmark(() => {
    const state = createConsoleSessionPaginationState();
    const firstRequest = beginConsoleSessionPageRequest(state, "active", { reset: true });
    applyConsoleSessionPage(state, firstRequest, activeFirst);
    const secondRequest = beginConsoleSessionPageRequest(state, "active");
    if (secondRequest) {
      applyConsoleSessionPage(state, secondRequest, activeSecond);
    }
    projectConsolePaginatedSessions(state, Array.from({ length: 5 }, (_, index) => ({
      id: `opened-tab-${index + 1}`,
      status: "completed",
      localDraft: `draft-${index + 1}`,
    })));
  });
}

function benchmarkFixture(count) {
  const sessions = buildFixture(count);
  const firstPages = buildFirstPages(sessions);
  const activeSecond = buildSessionListPage(sessions, {
    visibility: "active",
    limit: PAGE_LIMIT,
    cursor: firstPages.active.nextCursor || undefined,
  });
  const fullResponse = { sessions };
  const pagedResponse = {
    active: firstPages.active,
    hidden: firstPages.hidden,
  };
  const snapshotBase = {
    generatedAt: "2026-08-26T12:00:00.000Z",
    revision: 42,
    summary: { counts: { visibleSessions: count } },
    serverHealth: { status: "healthy" },
    clients: { total: 2 },
  };
  const fullSnapshot = { type: "console-snapshot", payload: { ...snapshotBase, sessions } };
  const compactSnapshot = { type: "console-snapshot", payload: snapshotBase };
  const fullResponseBytes = jsonBytes(fullResponse);
  const firstPageBytes = jsonBytes(pagedResponse);
  const reductionPercent = Number(((1 - (firstPageBytes / fullResponseBytes)) * 100).toFixed(2));

  return {
    sessionCount: count,
    responseBytes: {
      full: fullResponseBytes,
      activeAndHiddenFirstPages: firstPageBytes,
      reductionPercent,
    },
    snapshotBytes: {
      full: jsonBytes(fullSnapshot),
      compact: jsonBytes(compactSnapshot),
    },
    snapshotSerialization: {
      full: benchmark(() => JSON.stringify(fullSnapshot)),
      compact: benchmark(() => JSON.stringify(compactSnapshot)),
    },
    sessionPagination: {
      withoutSearch: benchmark(() => buildSessionListPage(sessions, {
        visibility: "active",
        limit: PAGE_LIMIT,
      })),
      withSearch: benchmark(() => buildSessionListPage(sessions, {
        visibility: "all",
        limit: PAGE_LIMIT,
        search: "GPT-5.6 project-11",
      })),
    },
    mergeAndFiveTabProjection: benchmarkMergeProjection(firstPages.active, activeSecond),
    rssBytes: process.memoryUsage().rss,
  };
}

const startedRss = process.memoryUsage().rss;
const results = SESSION_COUNTS.map(benchmarkFixture);
const finishedRss = process.memoryUsage().rss;
const tenThousand = results.find((result) => result.sessionCount === 10_000);
const thresholdPassed = Number(tenThousand?.responseBytes.reductionPercent || 0) >= 90;

console.log(JSON.stringify({
  sampleCount: SAMPLE_COUNT,
  pageLimit: PAGE_LIMIT,
  startedRssBytes: startedRss,
  finishedRssBytes: finishedRss,
  threshold: {
    name: "10,000 sessions first-page response reduction",
    minimumPercent: 90,
    passed: thresholdPassed,
  },
  results,
}, null, 2));

if (!thresholdPassed) {
  process.exitCode = 1;
}
