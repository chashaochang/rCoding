import test from "node:test";
import assert from "node:assert/strict";
import {
  deepSeekHarnessUsageCoordinate,
  normalizeDeepSeekHarnessUsage,
} from "./deepseek-harness-token-usage.js";

test("DeepSeek Harness usage 合并缓存输入并保留推理用量", () => {
  assert.deepEqual(
    normalizeDeepSeekHarnessUsage({
      inputTokens: 1_180,
      outputTokens: 531,
      cacheReadTokens: 16_896,
      cacheWriteTokens: 0,
      reasoningTokens: 17,
    }),
    {
      inputTokens: 18_076,
      cachedInputTokens: 16_896,
      outputTokens: 531,
      totalTokens: 18_607,
      reasoningOutputTokens: 17,
    },
  );
});

test("DeepSeek Harness usage 拒绝非法、负数、全零和溢出样本", () => {
  assert.equal(normalizeDeepSeekHarnessUsage(undefined), undefined);
  assert.equal(normalizeDeepSeekHarnessUsage({
    inputTokens: -1,
    outputTokens: 1,
  }), undefined);
  assert.equal(normalizeDeepSeekHarnessUsage({
    inputTokens: "10",
    outputTokens: 1,
  }), undefined);
  assert.equal(normalizeDeepSeekHarnessUsage({
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
  }), undefined);
  assert.equal(normalizeDeepSeekHarnessUsage({
    inputTokens: Number.MAX_SAFE_INTEGER,
    outputTokens: 1,
  }), undefined);
});

test("DeepSeek Harness usage 使用 turn 和 step 生成稳定去重坐标", () => {
  assert.equal(deepSeekHarnessUsageCoordinate(7, 3), "7:3");
  assert.equal(
    deepSeekHarnessUsageCoordinate({ id: "turn-a" }, { id: "step-b" }),
    "turn-a:step-b",
  );
  assert.equal(deepSeekHarnessUsageCoordinate(undefined, 3), undefined);
  assert.equal(deepSeekHarnessUsageCoordinate(7, ""), undefined);
});
