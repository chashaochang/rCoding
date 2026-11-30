import assert from "node:assert/strict";
import test from "node:test";
import { fillPiModelMetadata, undoPiModelMetadata } from "./console-assets/console-pi-model-catalog.js";

test("资料填空保留手工值、false/0、无效非空值和兼容能力，撤销保留后续编辑", () => {
  const current = { id: "model", name: "Manual", reasoning: false, contextWindow: "bad",
    api: "openai-responses", compat: { supportsStrictMode: false }, cost: { input: 0 } };
  const preset = { name: "Catalog", reasoning: true, contextWindow: 128000, maxTokens: 4096,
    input: ["text", "image"], cost: { input: 10, output: 0 } };
  const filled = fillPiModelMetadata(current, preset);
  assert.deepEqual(filled.draft, { ...current, maxTokens: 4096, input: ["text", "image"], cost: { input: 0, output: 0 } });
  filled.draft.maxTokens = 8192;
  assert.deepEqual(undoPiModelMetadata(filled.draft, filled.changes), { ...current, maxTokens: 8192 });
  assert.equal(current.cost.input, 0);
});

test("上下文或输出只有一项为手工值时，不填入会造成冲突的另一项", () => {
  const output = fillPiModelMetadata({ contextWindow: 1024 }, { maxTokens: 8192, name: "Model" });
  assert.equal(output.limitConflict, true);
  assert.deepEqual(output.draft, { contextWindow: 1024, name: "Model" });
  const context = fillPiModelMetadata({ maxTokens: 8192 }, { contextWindow: 1024 });
  assert.equal(context.limitConflict, true);
  assert.deepEqual(context.draft, { maxTokens: 8192 });
});
