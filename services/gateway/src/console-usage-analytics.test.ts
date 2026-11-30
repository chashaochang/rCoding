import assert from "node:assert/strict";
import test from "node:test";
import { buildConsoleUsageAnalytics } from "./console-usage-analytics.js";
import type { RemoteSession } from "./session.js";
import type { SessionTokenUsageStoreSnapshot } from "./session-token-usage.js";
import type { UsageLedgerSnapshot } from "./usage-ledger.js";
import type { UsageHistorySupplementSnapshot } from "./usage-history-supplement.js";

function session(input: Partial<RemoteSession> & Pick<RemoteSession, "id" | "title" | "workspacePath">): RemoteSession {
  return {
    id: input.id,
    title: input.title,
    workspacePath: input.workspacePath,
    status: input.status ?? "completed",
    command: "codex",
    args: [],
    prompt: input.title,
    provider: input.provider ?? "codex",
    modelLabel: input.modelLabel,
    createdAt: "2026-06-29T00:00:00.000Z",
    lastUpdatedAt: "2026-06-30T09:00:00.000Z",
    ...input,
  };
}

const sessions = [
  session({
    id: "s1",
    title: "新增 Console 用量页",
    workspacePath: "/data/remote_vibecoding_app",
    provider: "codex",
    modelLabel: "gpt-5.5",
  }),
  session({
    id: "s2",
    title: "修复 Gateway 部署",
    workspacePath: "/data/gateway_ops",
    provider: "claude-code",
    modelLabel: "claude-sonnet",
  }),
];

const usageLedgerSnapshot: UsageLedgerSnapshot = {
  version: 2,
  sessions: {
    s1: {
      sessionId: "s1",
      totalTokens: 7_000,
      lastTokens: 700,
      rawTotalTokens: 10_000,
      rawLastTokens: 1_000,
      updatedAt: "2026-06-30T09:00:00.000Z",
    },
    s2: {
      sessionId: "s2",
      totalTokens: 6_500,
      lastTokens: 650,
      rawTotalTokens: 7_500,
      rawLastTokens: 750,
      updatedAt: "2026-06-29T09:00:00.000Z",
    },
  },
  hourlyBuckets: {
    "2026-06-20T08:00:00.000Z": 500,
    "2026-06-29T08:00:00.000Z": 800,
    "2026-06-30T08:00:00.000Z": 1_600,
  },
  rawHourlyBuckets: {
    "2026-06-20T08:00:00.000Z": 900,
    "2026-06-29T08:00:00.000Z": 1_000,
    "2026-06-30T08:00:00.000Z": 2_000,
  },
  updatedAt: "2026-06-30T09:00:00.000Z",
};

const tokenUsageSnapshot: SessionTokenUsageStoreSnapshot = {
  version: 1,
  sessions: {
    s1: {
      totalTokens: 10_000,
      totalInputTokens: 8_000,
      totalCachedInputTokens: 3_000,
      totalOutputTokens: 2_000,
      totalReasoningOutputTokens: 500,
      lastTokens: 1_000,
      lastInputTokens: 700,
      lastCachedInputTokens: 200,
      lastOutputTokens: 300,
      lastReasoningOutputTokens: 50,
      lastEventTokens: 1_000,
      modelContextWindow: 20_000,
      updatedAt: "2026-06-30T09:00:00.000Z",
      isDeltaMode: false,
    },
    s2: {
      totalTokens: 7_500,
      totalInputTokens: 6_000,
      totalCachedInputTokens: 1_000,
      totalOutputTokens: 1_500,
      totalReasoningOutputTokens: 200,
      lastTokens: 750,
      lastInputTokens: 500,
      lastCachedInputTokens: 100,
      lastOutputTokens: 250,
      lastReasoningOutputTokens: 20,
      lastEventTokens: 750,
      modelContextWindow: 10_000,
      updatedAt: "2026-06-29T09:00:00.000Z",
      isDeltaMode: true,
    },
  },
  updatedAt: "2026-06-30T09:00:00.000Z",
};

test("buildConsoleUsageAnalytics 聚合 token 明细和缓存命中率", () => {
  const analytics = buildConsoleUsageAnalytics({
    now: new Date("2026-06-30T10:00:00.000Z"),
    period: "7d",
    sessions,
    usageLedgerSnapshot,
    tokenUsageSnapshot,
  });

  assert.equal(analytics.period, "7d");
  assert.equal(analytics.tokenBreakdown.rawTotalTokens, 17_500);
  assert.equal(analytics.tokenBreakdown.effectiveTotalTokens, 13_500);
  assert.equal(analytics.tokenBreakdown.inputTokens, 14_000);
  assert.equal(analytics.tokenBreakdown.cachedInputTokens, 4_000);
  assert.equal(analytics.tokenBreakdown.outputTokens, 3_500);
  assert.equal(analytics.tokenBreakdown.reasoningOutputTokens, 700);
  assert.equal(analytics.tokenBreakdown.cacheHitRate, 28.6);
  assert.equal(analytics.estimatedCost.estimated, true);
  assert.equal(analytics.estimatedCost.amount, 0);
});

test("精简用量保留所有图表和缓存命中率，不含费用、压力或排行", () => {
  const input = { now: new Date("2026-06-30T10:00:00Z"), sessions, usageLedgerSnapshot, tokenUsageSnapshot };
  const { rankings, contextPressure, estimatedCost, ...view } = buildConsoleUsageAnalytics(input);
  assert.ok(rankings.sessions.length && contextPressure.length && estimatedCost.estimated);
  assert.deepEqual(buildConsoleUsageAnalytics(input, true), view);
});

test("buildConsoleUsageAnalytics 区分生命周期累计与当前可见会话累计", () => {
  const analytics = buildConsoleUsageAnalytics({
    now: new Date("2026-06-30T10:00:00.000Z"),
    period: "7d",
    sessions: [
      sessions[0]!,
      { ...sessions[1]!, hiddenAt: "2026-06-30T09:30:00.000Z" },
    ],
    usageLedgerSnapshot: {
      ...usageLedgerSnapshot,
      sessions: {
        ...usageLedgerSnapshot.sessions,
        archived: {
          sessionId: "archived",
          totalTokens: 4_000,
          lastTokens: 400,
          rawTotalTokens: 5_000,
          rawLastTokens: 500,
          updatedAt: "2026-06-28T09:00:00.000Z",
        },
      },
    },
    tokenUsageSnapshot,
  });

  assert.equal(analytics.lifetimeRawTotalTokens, 22_500);
  assert.equal(analytics.tokenBreakdown.rawTotalTokens, 10_000);
});

test("buildConsoleUsageAnalytics 生成时间窗口趋势和排行", () => {
  const analytics = buildConsoleUsageAnalytics({
    now: new Date("2026-06-30T10:00:00.000Z"),
    period: "7d",
    sessions,
    usageLedgerSnapshot,
    tokenUsageSnapshot,
  });

  assert.equal(analytics.trend.length, 7);
  assert.equal(analytics.trend.at(-1)?.label, "6/30");
  assert.equal(analytics.trend.at(-1)?.rawTokens, 2_000);
  assert.equal(analytics.trend.at(-2)?.rawTokens, 1_000);
  assert.equal(analytics.rankings.sessions[0]?.id, "s1");
  assert.equal(analytics.rankings.sessions[0]?.rawTokens, 10_000);
  assert.equal(analytics.rankings.workspaces[0]?.label, "remote_vibecoding_app");
  assert.equal(analytics.rankings.providers[0]?.label, "codex");
  assert.equal(analytics.rankings.models[0]?.label, "gpt-5.5");
});

test("buildConsoleUsageAnalytics 计算上下文压力", () => {
  const analytics = buildConsoleUsageAnalytics({
    now: new Date("2026-06-30T10:00:00.000Z"),
    period: "7d",
    sessions,
    usageLedgerSnapshot,
    tokenUsageSnapshot,
  });

  assert.equal(analytics.contextPressure[0]?.sessionId, "s2");
  assert.equal(analytics.contextPressure[0]?.usedPercent, 75);
  assert.equal(analytics.contextPressure[0]?.tone, "attention");
  assert.equal(analytics.contextPressure[1]?.usedPercent, 50);
});

test("buildConsoleUsageAnalytics 生成最多 366 天的本地活跃日历", () => {
  const analytics = buildConsoleUsageAnalytics({
    now: new Date("2026-06-30T10:00:00.000Z"),
    period: "7d",
    sessions,
    usageLedgerSnapshot: {
      ...usageLedgerSnapshot,
      version: 3,
      detailedHourlyBuckets: {
        "2026-06-29T08:00:00.000Z": {
          s2: {
            totalTokens: 1_000,
            inputTokens: 800,
            cachedInputTokens: 200,
            outputTokens: 200,
            reasoningOutputTokens: 0,
          },
        },
        "2026-06-30T08:00:00.000Z": {
          s1: {
            totalTokens: 2_000,
            inputTokens: 1_600,
            cachedInputTokens: 400,
            outputTokens: 400,
            reasoningOutputTokens: 0,
          },
        },
      },
    },
    tokenUsageSnapshot,
  });

  assert.equal(analytics.dailyActivity.length, 366);
  assert.equal(analytics.dailyActivity.at(-1)?.date, "2026-06-30");
  assert.deepEqual(analytics.dailyActivity.slice(-2), [
    {
      date: "2026-06-29",
      rawTokens: 1_000,
      effectiveTokens: 800,
      sessionCount: 1,
    },
    {
      date: "2026-06-30",
      rawTokens: 2_000,
      effectiveTokens: 1_600,
      sessionCount: 1,
    },
  ]);
});

test("buildConsoleUsageAnalytics Provider 构成按原始 Token 计算占比和排序", () => {
  const configuredSessions = [
    { ...sessions[0]!, providerConfigId: "codex-official", providerDisplayName: "Official Codex" },
    { ...sessions[1]!, providerConfigId: "claude-main", providerDisplayName: "Claude Code Main" },
  ];
  const analytics = buildConsoleUsageAnalytics({
    now: new Date("2026-06-30T10:00:00.000Z"),
    period: "7d",
    sessions: configuredSessions,
    usageLedgerSnapshot: {
      ...usageLedgerSnapshot,
      version: 3,
      detailedHourlyBuckets: {
        "2026-06-29T08:00:00.000Z": {
          s2: {
            totalTokens: 1_000,
            inputTokens: 900,
            cachedInputTokens: 0,
            outputTokens: 100,
            reasoningOutputTokens: 0,
          },
        },
        "2026-06-30T08:00:00.000Z": {
          s1: {
            totalTokens: 3_000,
            inputTokens: 2_800,
            cachedInputTokens: 2_700,
            outputTokens: 200,
            reasoningOutputTokens: 0,
          },
        },
      },
    },
    tokenUsageSnapshot,
  });

  assert.deepEqual(analytics.providerBreakdown, [
    {
      id: "codex-official",
      label: "Official Codex",
      sessionCount: 1,
      rawTokens: 3_000,
      effectiveTokens: 300,
      sharePercent: 75,
    },
    {
      id: "claude-main",
      label: "Claude Code Main",
      sessionCount: 1,
      rawTokens: 1_000,
      effectiveTokens: 1_000,
      sharePercent: 25,
    },
  ]);
});

test("buildConsoleUsageAnalytics 每日用量保留隐藏和历史会话", () => {
  const analytics = buildConsoleUsageAnalytics({
    now: new Date("2026-01-02T12:00:00.000Z"),
    period: "7d",
    sessions: [
      { ...sessions[0]!, lastUpdatedAt: "2026-01-01T12:00:00.000Z" },
      { ...sessions[1]!, hiddenAt: "2026-01-02T12:00:00.000Z" },
    ],
    usageLedgerSnapshot: {
      version: 3,
      sessions: {},
      hourlyBuckets: {},
      rawHourlyBuckets: {},
      detailedHourlyBuckets: {
        "2026-01-01T12:00:00.000Z": {
          s1: {
            totalTokens: 900,
            inputTokens: 700,
            cachedInputTokens: 200,
            outputTokens: 200,
            reasoningOutputTokens: 0,
          },
          s2: {
            totalTokens: 8_000,
            inputTokens: 7_000,
            cachedInputTokens: 1_000,
            outputTokens: 1_000,
            reasoningOutputTokens: 0,
          },
          historical: {
            totalTokens: 600,
            inputTokens: 500,
            cachedInputTokens: 100,
            outputTokens: 100,
            reasoningOutputTokens: 0,
          },
        },
      },
    },
  });

  const newYearDay = analytics.dailyActivity.find((item) => item.date === "2026-01-01");
  assert.deepEqual(newYearDay, {
    date: "2026-01-01",
    rawTokens: 9_500,
    effectiveTokens: 8_200,
    sessionCount: 3,
  });
  // Provider 构成仍是当前可见会话口径，不随日历扩展到隐藏历史。
  assert.equal(analytics.providerBreakdown.length, 1);
  assert.equal(analytics.providerBreakdown[0]?.rawTokens, 900);
});

test("buildConsoleUsageAnalytics 空数据保持固定日历且不伪造 Provider", () => {
  const analytics = buildConsoleUsageAnalytics({
    now: new Date("2026-09-21T12:00:00+08:00"),
    period: "30d",
    sessions: [],
    usageLedgerSnapshot: {
      version: 3,
      sessions: {},
      hourlyBuckets: {},
      rawHourlyBuckets: {},
      detailedHourlyBuckets: {},
    },
  });

  assert.equal(analytics.dailyActivity.length, 366);
  assert.equal(analytics.dailyActivity.every((item) => (
    item.rawTokens === 0
    && item.effectiveTokens === 0
    && item.sessionCount === 0
  )), true);
  assert.equal(analytics.lifetimeRawTotalTokens, 0);
  assert.deepEqual(analytics.providerBreakdown, []);
});

test("buildConsoleUsageAnalytics 保守合并历史会话累计和年度日历", () => {
  const detailedSnapshot: UsageLedgerSnapshot = {
    ...usageLedgerSnapshot,
    version: 3,
    detailedHourlyBuckets: {
      "2026-06-29T08:00:00.000Z": {
        s2: {
          totalTokens: 1_000,
          inputTokens: 800,
          cachedInputTokens: 200,
          outputTokens: 200,
          reasoningOutputTokens: 0,
        },
      },
      "2026-06-30T08:00:00.000Z": {
        s1: {
          totalTokens: 2_000,
          inputTokens: 1_600,
          cachedInputTokens: 400,
          outputTokens: 400,
          reasoningOutputTokens: 0,
        },
      },
    },
  };
  const supplement: UsageHistorySupplementSnapshot = {
    version: 1,
    generatedAt: "2026-06-30T10:00:00.000Z",
    sourceDatabaseSha256: "a".repeat(64),
    sessions: {
      s1: { rawTokens: 9_000 },
      s2: { rawTokens: 9_000 },
      recovered: { rawTokens: 5_000 },
    },
    daily: {
      "2026-06-29": {
        rawTokens: 1_200,
        effectiveTokens: 900,
        sessionCount: 2,
      },
      "2026-06-30": {
        rawTokens: 1_500,
        effectiveTokens: 1_700,
        sessionCount: 3,
      },
    },
  };

  const baseline = buildConsoleUsageAnalytics({
    now: new Date("2026-06-30T10:00:00.000Z"),
    period: "7d",
    sessions,
    usageLedgerSnapshot: detailedSnapshot,
    tokenUsageSnapshot,
  });
  const analytics = buildConsoleUsageAnalytics({
    now: new Date("2026-06-30T10:00:00.000Z"),
    period: "7d",
    sessions,
    usageLedgerSnapshot: detailedSnapshot,
    tokenUsageSnapshot,
    usageHistorySupplement: supplement,
  });

  assert.equal(analytics.lifetimeRawTotalTokens, 24_000);
  assert.deepEqual(analytics.dailyActivity.slice(-2), [
    {
      date: "2026-06-29",
      rawTokens: 1_200,
      effectiveTokens: 900,
      sessionCount: 2,
    },
    {
      date: "2026-06-30",
      rawTokens: 2_000,
      effectiveTokens: 1_700,
      sessionCount: 3,
    },
  ]);
  assert.deepEqual(analytics.trend, baseline.trend);
  assert.deepEqual(analytics.providerBreakdown, baseline.providerBreakdown);
  assert.deepEqual(analytics.rankings, baseline.rankings);
  assert.deepEqual(analytics.tokenBreakdown, baseline.tokenBreakdown);
});
