import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { ModelReasoningPolicyStore, writeModelReasoningPolicyState } from "./model-reasoning-policy-store.js";
import { activateModelReasoningPolicy, resolveModelReasoning } from "./model-reasoning-policy.js";
import type { ModelReasoningPolicyDocument } from "./model-reasoning-policy-schema.js";

const builtin = (): ModelReasoningPolicyDocument => ({ schemaVersion: 1,
  fallback: { efforts: ["low", "medium", "high"] },
  models: [{ protocol: "codex", model: "known", efforts: ["high"], defaultEffort: "high" },
    { protocol: "claude-code", model: "removed", efforts: ["low"] }] });
function file(t: test.TestContext) {
  const dir = mkdtempSync(path.join(tmpdir(), "rcoding-reasoning-store-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, "model-reasoning-policy.json");
}

test("初始化、保存和重载使用唯一策略，返回对象与各协议 revision 隔离", async (t) => {
  const filePath = file(t);
  const store = await ModelReasoningPolicyStore.open({ filePath, builtin: builtin() });
  t.after(activateModelReasoningPolicy(store));
  const initial = store.snapshot();
  const codexRevision = store.revision("codex");
  const policy = store.document();
  policy.models.push({ protocol: "pi-agent", model: "pi", efforts: ["NativeDeep"], defaultEffort: "NativeDeep" });
  const saved = await store.save({ revision: initial.revision, policy });
  assert.equal(store.revision("codex"), codexRevision);
  assert.notEqual(saved.revision, initial.revision);
  assert.equal(resolveModelReasoning({ type: "pi-agent" }, "pi").defaultEffort, "NativeDeep");
  saved.policy.models[0]!.efforts.push("bad");
  assert.equal(store.document().models.some((item) => item.efforts.includes("bad")), false);
  const reloaded = await ModelReasoningPolicyStore.open({ filePath, builtin: builtin() });
  assert.deepEqual(reloaded.document(), store.document());
  const disk = JSON.parse(readFileSync(filePath, "utf8"));
  assert.deepEqual(disk.policy, store.document());
  assert.equal(Object.hasOwn(disk, "reasoningPolicy"), false);
});

test("升级更新未维护条目，保留人工档位、自定义型号和跨版本删除", async (t) => {
  const filePath = file(t);
  const store = await ModelReasoningPolicyStore.open({ filePath, builtin: builtin() });
  const policy = store.document();
  policy.models = policy.models.filter((item) => item.model !== "removed");
  policy.models.find((item) => item.model === "known")!.efforts = ["low"];
  policy.models.find((item) => item.model === "known")!.defaultEffort = "low";
  policy.models.push({ protocol: "codex", model: "custom", efforts: [] });
  await store.save({ revision: store.revision(), policy });
  const newer = builtin();
  newer.models = [{ protocol: "codex", model: "known", efforts: ["max"], defaultEffort: "max" },
    { protocol: "codex", model: "new", efforts: ["high"] }];
  const upgrade = await ModelReasoningPolicyStore.open({ filePath, builtin: newer });
  assert.deepEqual(upgrade.resolve("codex", "known").efforts.map((item) => item.id), ["low"]);
  assert.equal(upgrade.resolve("codex", "custom").status, "unsupported");
  assert.equal(upgrade.resolve("codex", "new").source, "model-policy");
  const reintroduced = { ...newer, models: [...newer.models, builtin().models[1]!] };
  const next = await ModelReasoningPolicyStore.open({ filePath, builtin: reintroduced });
  assert.equal(next.document().models.some((item) => item.model === "removed"), false);
  const untouched = await ModelReasoningPolicyStore.open({ filePath: file(t), builtin: builtin() });
  const updated = await ModelReasoningPolicyStore.open({ filePath: untouched.filePath, builtin: newer });
  assert.equal(updated.resolve("codex", "known").defaultEffort, "max");
  assert.equal(updated.document().models.some((item) => item.model === "removed"), false);
});

test("人工维护意图不会因新版内置恰好相同而在后续升级丢失", async (t) => {
  const filePath = file(t);
  const store = await ModelReasoningPolicyStore.open({ filePath, builtin: builtin() });
  const policy = store.document();
  const known = policy.models.find((item) => item.model === "known")!;
  known.efforts = ["low"];
  known.defaultEffort = "low";
  policy.fallback.defaultEffort = "high";
  policy.models.push({ protocol: "codex", model: "custom", efforts: ["medium"] });
  await store.save({ revision: store.revision(), policy });
  const agrees = structuredClone(policy);
  const equalUpgrade = await ModelReasoningPolicyStore.open({ filePath, builtin: agrees });
  assert.equal(equalUpgrade.snapshot().customModels.some((item) => item.model === "known"), true);
  const later = structuredClone(agrees);
  later.models.find((item) => item.model === "known")!.efforts = ["max"];
  later.models.find((item) => item.model === "known")!.defaultEffort = "max";
  later.models.find((item) => item.model === "custom")!.efforts = [];
  later.fallback.defaultEffort = "low";
  const laterUpgrade = await ModelReasoningPolicyStore.open({ filePath, builtin: later });
  assert.equal(laterUpgrade.resolve("codex", "known").defaultEffort, "low");
  assert.deepEqual(laterUpgrade.resolve("codex", "custom").efforts.map((item) => item.id), ["medium"]);
  assert.equal(laterUpgrade.resolve("codex", "unknown").defaultEffort, "high");
});

test("过期、无效、并发和磁盘失败不污染有效索引与已保存内容", async (t) => {
  const filePath = file(t);
  let fail = false;
  let release: (() => void) | undefined;
  let hold = false;
  const store = await ModelReasoningPolicyStore.open({ filePath, builtin: builtin(),
    writeState: async (file, state) => {
      if (fail) throw new Error("disk full");
      if (hold) await new Promise<void>((resolve) => { release = resolve; });
      await writeModelReasoningPolicyState(file, state);
    } });
  const old = store.snapshot();
  const original = readFileSync(filePath, "utf8");
  await assert.rejects(store.save({ revision: "old", policy: old.policy }), /revision_conflict/);
  await assert.rejects(store.save({ revision: old.revision, policy: { ...old.policy, extra: true } }), /model_reasoning_policy/);
  const policy = { ...old.policy, models: [] };
  fail = true;
  await assert.rejects(store.save({ revision: old.revision, policy }), /disk full/);
  assert.deepEqual(store.snapshot(), old);
  assert.equal(readFileSync(filePath, "utf8"), original);
  fail = false; hold = true;
  const pending = store.save({ revision: old.revision, policy });
  while (!release) await new Promise((resolve) => setImmediate(resolve));
  await assert.rejects(store.save({ revision: old.revision, policy }), /busy/);
  release();
  await pending;
  assert.deepEqual(store.document().models, []);
});

test("坏存量文件不回退或覆盖，外部文件改动不会被页面旧快照覆盖", async (t) => {
  const filePath = file(t);
  writeFileSync(filePath, "{broken");
  await assert.rejects(ModelReasoningPolicyStore.open({ filePath, builtin: builtin() }));
  assert.equal(readFileSync(filePath, "utf8"), "{broken");
  const store = await ModelReasoningPolicyStore.open({ filePath: file(t), builtin: builtin() });
  const state = JSON.parse(readFileSync(store.filePath, "utf8"));
  state.policy.models = [];
  writeFileSync(store.filePath, JSON.stringify(state));
  await assert.rejects(store.save({ revision: store.revision(), policy: store.document() }), /disk_changed/);
  assert.deepEqual(JSON.parse(readFileSync(store.filePath, "utf8")).policy.models, []);
});

test("持久化文件权限受限，符号链接目标不会被读取或覆盖", async (t) => {
  if (process.platform === "win32") return;
  const store = await ModelReasoningPolicyStore.open({ filePath: file(t), builtin: builtin() });
  assert.equal(statSync(store.filePath).mode & 0o777, 0o600);
  const link = file(t);
  const original = readFileSync(store.filePath, "utf8");
  symlinkSync(store.filePath, link);
  await assert.rejects(ModelReasoningPolicyStore.open({ filePath: link, builtin: builtin() }), /file_invalid/);
  await assert.rejects(writeModelReasoningPolicyState(link, JSON.parse(original)), /file_invalid/);
  assert.equal(readFileSync(store.filePath, "utf8"), original);
});
