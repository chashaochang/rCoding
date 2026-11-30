import assert from "node:assert/strict";
import test from "node:test";
import { buildConsoleQualityAnalytics } from "./console-quality-analytics.js";
import type { RemoteSession, SessionStatus } from "./session.js";
import type { SessionSummary } from "./session-summary.js";

function session(input: Partial<RemoteSession> & Pick<RemoteSession, "id" | "title" | "workspacePath" | "status">): RemoteSession {
  return {
    id: input.id,
    title: input.title,
    workspacePath: input.workspacePath,
    status: input.status,
    command: "codex",
    args: [],
    prompt: input.title,
    provider: input.provider ?? "codex",
    modelLabel: input.modelLabel ?? "gpt-5.5",
    createdAt: "2026-06-30T00:00:00.000Z",
    lastUpdatedAt: "2026-06-30T00:00:00.000Z",
    ...input,
  };
}

function summary(input: {
  id: string;
  status: SessionStatus;
  changedFilesCount?: number;
  latestTest?: string;
  hasLargeDiff?: boolean;
  pendingApprovalCount?: number;
  pendingInputCount?: number;
}): SessionSummary {
  return {
    sessionId: input.id,
    status: input.status,
    statusLabel: input.status,
    nextAction: "查看最新进展",
    progressItems: [],
    changedFilesCount: input.changedFilesCount ?? 0,
    insertions: input.hasLargeDiff ? 900 : 10,
    deletions: input.hasLargeDiff ? 120 : 0,
    hasLargeDiff: input.hasLargeDiff ?? false,
    latestCommand: input.latestTest,
    latestTest: input.latestTest,
    pendingApprovalCount: input.pendingApprovalCount ?? 0,
    pendingInputCount: input.pendingInputCount ?? 0,
    updatedAt: "2026-06-30T00:00:00.000Z",
  };
}

const sessions = [
  session({
    id: "s1",
    title: "新增设置页",
    workspacePath: "/data/app",
    status: "completed",
    startedAt: "2026-06-30T00:00:00.000Z",
    finishedAt: "2026-06-30T01:00:00.000Z",
    provider: "codex",
    modelLabel: "gpt-5.5",
  }),
  session({
    id: "s2",
    title: "修复部署失败",
    workspacePath: "/data/app",
    status: "failed",
    startedAt: "2026-06-30T00:00:00.000Z",
    finishedAt: "2026-06-30T02:00:00.000Z",
    provider: "codex",
    modelLabel: "gpt-5.5",
    canResume: true,
    resumeStatus: "resumable",
  }),
  session({
    id: "s3",
    title: "取消实验任务",
    workspacePath: "/data/ops",
    status: "cancelled",
    lastTurnStartedAt: "2026-06-30T00:00:00.000Z",
    lastTurnFinishedAt: "2026-06-30T00:30:00.000Z",
    provider: "claude-code",
    modelLabel: "claude-sonnet",
  }),
  session({
    id: "s4",
    title: "长上下文分析",
    workspacePath: "/data/ops",
    status: "running",
    provider: "claude-code",
    modelLabel: "claude-sonnet",
  }),
  session({
    id: "s5",
    title: "等待授权",
    workspacePath: "/data/ops",
    status: "waiting-approval",
    provider: "codex",
    modelLabel: "gpt-5.5",
  }),
];

const summaries: Record<string, SessionSummary> = {
  s1: summary({
    id: "s1",
    status: "completed",
    changedFilesCount: 2,
    latestTest: "npm test",
  }),
  s2: summary({
    id: "s2",
    status: "failed",
    changedFilesCount: 3,
    hasLargeDiff: true,
  }),
  s3: summary({ id: "s3", status: "cancelled" }),
  s4: summary({ id: "s4", status: "running" }),
  s5: summary({
    id: "s5",
    status: "waiting-approval",
    pendingApprovalCount: 1,
  }),
};

test("buildConsoleQualityAnalytics 计算终态成功率并排除运行中任务", () => {
  const analytics = buildConsoleQualityAnalytics({
    sessions,
    summaries,
    tokenTotals: { s4: 250_000 },
    highTokenThreshold: 200_000,
  });

  assert.equal(analytics.rates.terminalCount, 3);
  assert.equal(analytics.rates.successRate, 33.3);
  assert.equal(analytics.rates.failureRate, 33.3);
  assert.equal(analytics.rates.cancelRate, 33.3);
  assert.equal(analytics.rates.runningCount, 1);
  assert.equal(analytics.rates.pendingCount, 1);
});

test("buildConsoleQualityAnalytics 计算耗时和验证覆盖", () => {
  const analytics = buildConsoleQualityAnalytics({
    sessions,
    summaries,
    tokenTotals: { s4: 250_000 },
    highTokenThreshold: 200_000,
  });

  assert.equal(analytics.durationStats.averageSeconds, 4_200);
  assert.equal(analytics.durationStats.p50Seconds, 3_600);
  assert.equal(analytics.durationStats.p95Seconds, 7_200);
  assert.equal(analytics.validationStats.changedSessionCount, 2);
  assert.equal(analytics.validationStats.verifiedSessionCount, 1);
  assert.equal(analytics.validationStats.missingTestCount, 1);
  assert.equal(analytics.validationStats.coverageRate, 50);
});

test("buildConsoleQualityAnalytics 汇总风险任务和维度质量", () => {
  const analytics = buildConsoleQualityAnalytics({
    sessions,
    summaries,
    tokenTotals: { s4: 250_000 },
    highTokenThreshold: 200_000,
  });

  const failed = analytics.riskySessions.find((row) => row.sessionId === "s2");
  assert.ok(failed);
  assert.equal(failed?.reasons.includes("失败"), true);
  assert.equal(failed?.reasons.includes("缺少验证"), true);
  assert.equal(failed?.reasons.includes("改动较大"), true);
  assert.equal(analytics.riskySessions.some((row) => row.sessionId === "s4" && row.reasons.includes("高消耗")), true);
  assert.equal(analytics.riskySessions.some((row) => row.sessionId === "s5" && row.reasons.includes("待处理")), true);
  assert.equal(analytics.workspaces.find((row) => row.id === "/data/app")?.successRate, 50);
  assert.equal(analytics.providers.find((row) => row.id === "codex")?.terminalCount, 2);
  assert.equal(analytics.models.find((row) => row.id === "gpt-5.5")?.sessionCount, 3);
});
