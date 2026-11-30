import test from "node:test";
import assert from "node:assert/strict";
import { tokenUsageFromEvents, sessionMessageView } from "./console-assets/console-utils.js";

test("上下文快照即使包含长 JSON 也不进入流水正文", () => {
  const jsonPayload = { turnId: "turn-".repeat(80), contextUsage: { usedTokens: 18_219, modelContextWindow: 1_000_000 } };
  assert.equal(sessionMessageView({ type: "session-output", timestamp: "2026-10-29T02:39:30Z", payload: {
    eventType: "thread/contextUsage/updated", jsonPayload, chunk: JSON.stringify(jsonPayload),
  } }), null);
});

test("Console 上下文回落不改累计、本轮消耗和计账轮次", () => {
  const usage = tokenUsageFromEvents([
    { type: "session-output", timestamp: "2026-10-29T02:27:32Z", payload: {
      eventType: "thread/tokenUsage/updated", jsonPayload: { turnId: "turn-1", tokenUsage: {
        mode: "delta", total: { totalTokens: 3_612_579 }, turnUsage: { totalTokens: 3_612_579 },
        last: { totalTokens: 458_344 }, modelContextWindow: 1_000_000 } } } },
    { type: "session-output", timestamp: "2026-10-29T02:39:30Z", payload: {
      eventType: "thread/contextUsage/updated", jsonPayload: { turnId: "turn-2",
        contextUsage: { usedTokens: 18_219, modelContextWindow: 1_000_000 } } } },
  ]);
  assert.equal(usage?.lastEventTokens, 18_219);
  assert.equal(usage?.lastTokens, 3_612_579);
  assert.equal(usage?.totalTokens, 3_612_579);
  assert.equal(usage?.turnId, "turn-1");
  assert.equal(usage?.isDeltaMode, true);
});

test("Console 回放旧版 ACP 3M 整轮累计事件时不覆盖先前的 180K 上下文快照", () => {
  const usage = tokenUsageFromEvents([
    {
      type: "session-output",
      timestamp: "2026-11-30T01:00:00Z",
      payload: {
        eventType: "thread/contextUsage/updated",
        jsonPayload: {
          sourceProvider: "antigravity",
          turnId: "turn-1",
          contextUsage: { usedTokens: 180_000, modelContextWindow: 1_000_000 },
        },
      },
    },
    {
      type: "session-output",
      timestamp: "2026-11-30T01:01:00Z",
      payload: {
        eventType: "thread/tokenUsage/updated",
        jsonPayload: {
          sourceProvider: "antigravity",
          turnId: "turn-1",
          tokenUsage: {
            mode: "delta",
            total: { totalTokens: 3_000_000, inputTokens: 2_950_000, cachedInputTokens: 2_500_000, outputTokens: 50_000 },
            turnUsage: { totalTokens: 3_000_000, inputTokens: 2_950_000, cachedInputTokens: 2_500_000, outputTokens: 50_000 },
            last: { totalTokens: 3_000_000, inputTokens: 2_950_000, cachedInputTokens: 2_500_000, outputTokens: 50_000 },
            modelContextWindow: 1_000_000,
          },
        },
      },
    },
  ]);
  assert.equal(usage?.lastEventTokens, 180_000);
  assert.equal(usage?.modelContextWindow, 1_000_000);
  assert.equal(usage?.lastTokens, 3_000_000);
  assert.equal(usage?.totalTokens, 3_000_000);
});
