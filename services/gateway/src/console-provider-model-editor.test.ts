import assert from "node:assert/strict";
import test from "node:test";
import { normalizeProviderModels, validateNewProviderModel } from "./console-assets/console-provider-model-editor.js";

test("模型 ID 精确去重，最多 256，不拆分逗号或换行", () => {
  assert.deepEqual(normalizeProviderModels([" a ", "a", "A", "", "b"]), ["a", "A", "b"]);
  assert.equal(normalizeProviderModels(Array.from({ length: 300 }, (_, i) => "m" + i)).length, 256);
  assert.equal(validateNewProviderModel("one\ntwo", []), "single");
  assert.equal(validateNewProviderModel("one,two", []), "single");
  assert.equal(validateNewProviderModel(" a ", ["a"]), "duplicate");
  assert.equal(validateNewProviderModel("x", Array.from({ length: 256 }, (_, i) => "m" + i)), "limit");
  assert.equal(validateNewProviderModel("claude-opus-5-5", []), null);
});
