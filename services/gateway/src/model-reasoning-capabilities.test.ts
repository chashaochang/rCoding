import assert from "node:assert/strict";
import test from "node:test";
import { parseModelReasoningCapabilities } from "./model-reasoning-capabilities.js";

test("missing metadata is unknown and never invents four efforts", () => {
  const capability = parseModelReasoningCapabilities({ id: "future-model" }, "provider-api");
  assert.equal(capability.status, "unknown");
  assert.deepEqual(capability.efforts, []);
});

test("explicit empty list and supportsEffort false mean unsupported", () => {
  assert.equal(parseModelReasoningCapabilities({
    supportedReasoningEfforts: [],
  }, "codex").status, "unsupported");
  assert.equal(parseModelReasoningCapabilities({
    supportsEffort: false,
  }, "claude-sdk").status, "unsupported");
});

test("Codex metadata preserves raw IDs, descriptions and default", () => {
  const capability = parseModelReasoningCapabilities({
    supportedReasoningEfforts: [
      { reasoningEffort: "HighPlus", description: "深度推理" },
      { reasoningEffort: "HighPlus" },
      { reasoningEffort: "low" },
    ],
    defaultReasoningEffort: "HighPlus",
  }, "codex");
  assert.deepEqual(capability.efforts.map((effort) => effort.id), ["HighPlus", "low"]);
  assert.equal(capability.defaultEffort, "HighPlus");
  assert.equal(capability.efforts[0]?.description, "深度推理");
});

test("Harness reasoning and Claude SDK levels are parsed without a model table", () => {
  const harness = parseModelReasoningCapabilities({
    reasoning: { efforts: [{ id: "ExtremeV2", name: "深入" }], defaultEffort: "ExtremeV2" },
  }, "harness");
  assert.equal(harness.efforts[0]?.label, "深入");
  assert.equal(harness.defaultEffort, "ExtremeV2");
  assert.deepEqual(parseModelReasoningCapabilities({
    supportsEffort: true, supportedEffortLevels: ["max", "xhigh"],
  }, "claude-sdk").efforts.map((effort) => effort.id), ["max", "xhigh"]);
});

test("OpenRouter-style extension is explicit; parameter names alone are insufficient", () => {
  assert.deepEqual(parseModelReasoningCapabilities({
    reasoning: { supported_efforts: ["low", null, "XHigh"] },
  }, "provider-api").efforts.map((effort) => effort.id), ["low", "XHigh"]);
  assert.equal(parseModelReasoningCapabilities({
    supported_parameters: ["reasoning"],
  }, "provider-api").status, "unknown");
});

test("effort IDs and list size are bounded and invalid defaults are ignored", () => {
  const capability = parseModelReasoningCapabilities({
    supportedEffortLevels: ["bad\nid", "x".repeat(65), ...Array.from({ length: 80 }, (_, i) => `native-${i}`)],
    defaultReasoningEffort: "missing",
  }, "provider-api");
  assert.equal(capability.efforts.length, 32);
  assert.equal(capability.defaultEffort, undefined);
  assert.equal(capability.efforts[0]?.id, "native-0");
});
