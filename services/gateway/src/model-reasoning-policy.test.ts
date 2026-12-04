import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { compileModelReasoningPolicy } from "./model-reasoning-policy-schema.js";
import { loadModelReasoningPolicy, resolveModelReasoning } from "./model-reasoning-policy.js";
import { resolveProviderModelOptions } from "./provider-model-options.js";
import type { StoredProviderConfig } from "./provider-config.js";
import { modelOptionsFromMetadata } from "./provider-model-discovery-adapters.js";

const fallback = { efforts: ["low", "medium", "high"] };
const data = (models: unknown[] = []) => ({ schemaVersion: 1, fallback, models });
const ids = (value: { efforts: { id: string }[] }) => value.efforts.map((item) => item.id);
function provider(): StoredProviderConfig {
  return { id: "one", type: "openai-compatible", providerName: "custom", enabled: true,
    displayName: "custom", baseUrl: "https://one.invalid/v1", models: ["gpt-6.1-sol", "future"],
    modelsSource: "manual", updatedAt: "1", order: 0 };
}

test("完整 ID 和协议精确匹配，别名、前缀、大小写都不推断", () => {
  const index = compileModelReasoningPolicy(data([
    { protocol: "codex", model: "exact", efforts: ["high", "max"], defaultEffort: "max" },
    { protocol: "claude-code", model: "exact", efforts: ["low"] },
  ]));
  assert.deepEqual(ids(index.resolve("codex", "exact")), ["high", "max"]);
  assert.equal(index.resolve("codex", "exact").defaultEffort, "max");
  assert.equal(index.resolve("codex", "exact").source, "model-policy");
  assert.deepEqual(ids(index.resolve("claude-code", "exact")), ["low"]);
  for (const model of ["exact-preview", "EXACT", "exact[1m]", "alias", " exact"]) {
    assert.deepEqual(ids(index.resolve("codex", model)), fallback.efforts);
    assert.equal(index.resolve("codex", model).source, "model-fallback");
    assert.equal(index.resolve("codex", model).defaultEffort, undefined);
  }
});

test("空列表明确关闭，默认只采用 JSON 明确指定值", () => {
  const index = compileModelReasoningPolicy(data([
    { protocol: "codex", model: "off", efforts: [] },
    { protocol: "codex", model: "no-default", efforts: ["low", "high"] },
  ]));
  assert.deepEqual(ids(index.resolve("codex", "off")), []);
  assert.equal(index.resolve("codex", "off").status, "unsupported");
  assert.equal(index.resolve("codex", "no-default").defaultEffort, undefined);
  const explicit = compileModelReasoningPolicy({ ...data(), fallback: { ...fallback, defaultEffort: "high" } });
  assert.equal(explicit.resolve("codex", "future").defaultEffort, "high");
});

test("索引不持有输入引用，返回数组不污染后续解析", () => {
  const source = data([{ protocol: "codex", model: "one", efforts: ["high"] }]);
  const index = compileModelReasoningPolicy(source);
  (source.models[0] as { efforts: string[] }).efforts.push("low");
  index.resolve("codex", "one").efforts.push({ id: "max", label: "max" });
  index.resolve("codex", "future").efforts[0]!.id = "bad";
  assert.deepEqual(ids(index.resolve("codex", "one")), ["high"]);
  assert.deepEqual(ids(index.resolve("codex", "future")), fallback.efforts);
});

test("schema、未知字段、重复、协议外档位和无效默认全部拒绝", () => {
  const entry = { protocol: "codex", model: "one", efforts: ["high"] };
  for (const input of [null, [], false, { ...data(), schemaVersion: 2 },
    { ...data(), extra: true }, { ...data(), fallback: { efforts: ["high"] } },
    { ...data(), fallback: { ...fallback, extra: true } },
    { ...data(), models: {} }, data([entry, entry]), data([{ ...entry, extra: true }]),
    data([{ ...entry, protocol: "openai-compatible" }]),
    data([{ ...entry, model: "" }]), data([{ ...entry, model: " one" }]),
    data([{ ...entry, model: "bad\nid" }]), data([{ ...entry, model: "m".repeat(257) }]),
    data([{ ...entry, efforts: ["high", "high"] }]),
    data([{ ...entry, efforts: ["NativeDeep"] }]),
    data([{ ...entry, efforts: [], defaultEffort: "high" }]),
    data([{ ...entry, defaultEffort: "max" }]),
    data([{ ...entry, protocol: "claude-code", efforts: ["ultra"] }]),
    data([{ ...entry, protocol: "pi-agent", efforts: ["bad\nid"] }]),
    data([{ ...entry, protocol: "pi-agent", efforts: Array.from({ length: 33 }, (_, i) => `e${i}`) }]),
    data(Array.from({ length: 4097 }, (_, i) => ({ ...entry, model: `m${i}` }))),
  ]) assert.throws(() => compileModelReasoningPolicy(input), /model_reasoning_policy/);
});

test("最大规模规则精确查表，PI 原生档位不被 Codex 档位表覆盖", (t) => {
  const started = performance.now();
  const index = compileModelReasoningPolicy(data(Array.from({ length: 4096 }, (_, i) => ({
    protocol: "pi-agent", model: `m${i}`, efforts: ["NativeDeep"], defaultEffort: "NativeDeep",
  }))));
  for (let i = 0; i < 4096; i++) assert.equal(index.resolve("pi-agent", `m${i}`).defaultEffort, "NativeDeep");
  assert.deepEqual(ids(index.resolve("codex", "m4095")), fallback.efforts);
  t.diagnostic(`4096 条规则编译和逐项查表 ${(performance.now() - started).toFixed(2)}ms`);
});

test("启动资源缺失、无效 JSON、过大文件直接失败，不能静默使用历史策略", (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "rcoding-json-policy-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "policy.json");
  assert.throws(() => loadModelReasoningPolicy(file));
  writeFileSync(file, "{broken");
  assert.throws(() => loadModelReasoningPolicy(file), /model_reasoning_policy_json_invalid/);
  writeFileSync(file, " ".repeat(1024 * 1024 + 1));
  assert.throws(() => loadModelReasoningPolicy(file), /model_reasoning_policy_file_too_large/);
  writeFileSync(file, JSON.stringify(data()));
  assert.deepEqual(ids(loadModelReasoningPolicy(file).resolve("codex", "future")), fallback.efforts);
});

test("官方和兼容共用 Codex 规则，上游列表、标签、默认及遗留覆盖不能改写结果", () => {
  const config = provider();
  Object.assign(config, { reasoningPolicy: { modelOverrides: [{ model: "gpt-6.1-sol", efforts: ["high"] }] } });
  const raw = modelOptionsFromMetadata([
    { id: "gpt-6.1-sol", supportedEffortLevels: ["high"], defaultReasoningEffort: "high" },
    { id: "future", supportsEffort: false },
  ], "upstream");
  const result = resolveProviderModelOptions(config, raw);
  assert.deepEqual(result[0]?.supportedReasoningEfforts, ["low", "medium", "high", "xhigh", "max", "ultra"]);
  assert.equal(result[0]?.reasoning?.defaultEffort, "low");
  assert.equal(result[0]?.reasoning?.source, "model-policy");
  assert.deepEqual(result[1]?.supportedReasoningEfforts, fallback.efforts);
  assert.equal(result[1]?.reasoning?.defaultEffort, undefined);
  assert.equal(result[1]?.reasoning?.source, "model-fallback");
  const native: StoredProviderConfig = { ...config, type: "codex", providerName: "openai", baseUrl: "" };
  assert.deepEqual(resolveProviderModelOptions(native, raw), result);
  assert.deepEqual(resolveProviderModelOptions(config, result), result);
  assert.deepEqual(raw[0]?.supportedReasoningEfforts, ["high"]);
});

test("JSON 规则不扩模型名单，未知型号仍三档，目录最多 256 型号", () => {
  const config = provider();
  config.models = ["future"];
  assert.deepEqual(resolveProviderModelOptions(config, []).map((item) => item.id), ["future"]);
  config.models = Array.from({ length: 300 }, (_, i) => `m${i}`);
  assert.equal(resolveProviderModelOptions(config, []).length, 256);
  const capability = resolveModelReasoning(config, "gpt-6-sol");
  assert.deepEqual(ids(capability), ["low", "medium", "high", "xhigh", "max", "ultra"]);
  assert.equal(capability.defaultEffort, "medium");
});

test("本地 Harness 不展示无法发送的参数，有远端通道时才应用 JSON", () => {
  const config: StoredProviderConfig = { ...provider(), type: "deepseek-harness",
    command: "dsh", defaultModel: "future", baseUrl: "" };
  assert.deepEqual(ids(resolveModelReasoning(config, "future")), []);
  assert.equal(resolveModelReasoning(config, "future").source, "runtime-protocol");
  config.baseUrl = "https://harness.invalid";
  assert.deepEqual(ids(resolveModelReasoning(config, "future")), fallback.efforts);
});
