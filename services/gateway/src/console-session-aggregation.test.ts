import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import test from "node:test";
import {
  buildConsoleSessionAggregation,
  resolveConsoleModelUsage,
} from "./console-session-aggregation.js";

test("单次聚合保持 workspace top model 与 provider 模型用量语义", () => {
  const aggregation = buildConsoleSessionAggregation([
    {
      workspacePath: "/data/a",
      provider: "codex",
      modelLabel: "GPT-5.5",
      tokenTotal: 200,
    },
    {
      workspacePath: "/data/a",
      provider: "codex",
      modelLabel: "gpt-5.5",
      tokenTotal: 100,
    },
    {
      workspacePath: "/data/a",
      provider: "codex",
      modelLabel: "GPT-5.5",
      tokenTotal: 50,
    },
    {
      workspacePath: "/data/b",
      provider: "claude-code",
      modelLabel: "claude-sonnet",
      tokenTotal: 300,
    },
    {
      workspacePath: "/data/b",
      provider: "unknown",
      modelLabel: "",
      tokenTotal: 400,
    },
  ]);

  assert.equal(aggregation.workspaceTopModels.get("/data/a"), "GPT-5.5");
  assert.equal(aggregation.workspaceTopModels.get("/data/b"), "claude-sonnet");
  assert.deepEqual(
    resolveConsoleModelUsage(
      aggregation,
      "codex",
      "gpt-5.5",
      "GPT-5.5",
    ),
    { sessionCount: 3, tokenTotal: 350 },
  );
  assert.deepEqual(
    resolveConsoleModelUsage(
      aggregation,
      "claude-code",
      "claude-sonnet",
      "claude-sonnet",
    ),
    { sessionCount: 1, tokenTotal: 300 },
  );
  assert.deepEqual(
    resolveConsoleModelUsage(aggregation, "codex", "missing", "Missing"),
    { sessionCount: 0, tokenTotal: 0 },
  );
});

test("workspace 模型计数同票时保留首次出现模型", () => {
  const aggregation = buildConsoleSessionAggregation([
    {
      workspacePath: "/data/a",
      provider: "codex",
      modelLabel: "gpt-first",
      tokenTotal: 10,
    },
    {
      workspacePath: "/data/a",
      provider: "codex",
      modelLabel: "gpt-second",
      tokenTotal: 20,
    },
  ]);

  assert.equal(aggregation.workspaceTopModels.get("/data/a"), "gpt-first");
});

test("10,000 会话聚合保持线性关键路径", () => {
  const rows = Array.from({ length: 10_000 }, (_, index) => ({
    workspacePath: `/data/workspace-${index % 100}`,
    provider: index % 3 === 0 ? "claude-code" : "codex",
    modelLabel: `model-${index % 20}`,
    tokenTotal: index % 10_000,
  }));

  const startedAt = performance.now();
  const aggregation = buildConsoleSessionAggregation(rows);
  const elapsedMs = performance.now() - startedAt;

  assert.equal(aggregation.workspaceTopModels.size, 100);
  assert.ok(
    resolveConsoleModelUsage(
      aggregation,
      "codex",
      "model-1",
      "model-1",
    ).sessionCount > 0,
  );
  assert.ok(elapsedMs < 1_000, `10,000 会话聚合耗时 ${elapsedMs.toFixed(1)}ms`);
});
