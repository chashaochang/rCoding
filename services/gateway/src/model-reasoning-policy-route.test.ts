import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { ModelReasoningPolicyStore } from "./model-reasoning-policy-store.js";
import { handleModelReasoningPolicyRoute } from "./model-reasoning-policy-route.js";

test("全局维护接口认证、完整 JSON 保存、冲突与严格输入校验", async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "rcoding-reasoning-route-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = await ModelReasoningPolicyStore.open({ filePath: path.join(dir, "policy.json"),
    builtin: { schemaVersion: 1, fallback: { efforts: ["low", "medium", "high"] }, models: [] } });
  const input = { pathname: "/model-reasoning-policy", method: "GET", authorized: true, readBody: async () => ({}) };
  assert.equal((await handleModelReasoningPolicyRoute({ ...input, authorized: false }, store))?.statusCode, 401);
  assert.equal(await handleModelReasoningPolicyRoute({ ...input, pathname: "/other" }, store), undefined);
  assert.equal((await handleModelReasoningPolicyRoute({ ...input, method: "DELETE" }, store))?.statusCode, 405);
  const initial = store.snapshot();
  const policy = { ...initial.policy, models: [{ protocol: "codex", model: "future", efforts: ["high"] }] };
  const saved = await handleModelReasoningPolicyRoute({ ...input, method: "PUT",
    readBody: async () => ({ revision: initial.revision, policy }) }, store);
  assert.equal(saved?.statusCode, 200);
  assert.equal((await handleModelReasoningPolicyRoute({ ...input, method: "PUT",
    readBody: async () => ({ revision: initial.revision, policy }) }, store))?.statusCode, 409);
  for (const body of [null, [], { policy }, { revision: store.revision(), policy, apiKey: "secret" },
    { revision: store.revision(), policy: { ...policy, models: [...policy.models, ...policy.models] } }]) {
    const result = await handleModelReasoningPolicyRoute({ ...input, method: "PUT", readBody: async () => body }, store);
    assert.equal(result?.statusCode, 400);
    assert.equal(JSON.stringify(result).includes("secret"), false);
  }
});

test("请求体超限和无效 JSON 返回产品错误，IO 失败不暴露磁盘路径或凭据", async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "rcoding-reasoning-route-error-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let fail = false;
  const { writeModelReasoningPolicyState } = await import("./model-reasoning-policy-store.js");
  const store = await ModelReasoningPolicyStore.open({ filePath: path.join(dir, "policy.json"),
    builtin: { schemaVersion: 1, fallback: { efforts: ["low", "medium", "high"] }, models: [] },
    writeState: async (file, state) => {
      if (fail) throw new Error("disk /private/path password=hidden-secret");
      return writeModelReasoningPolicyState(file, state);
    } });
  const request = { pathname: "/model-reasoning-policy", method: "PUT", authorized: true };
  for (const [error, expected] of [["request_body_too_large", 413], ["invalid_json_body", 400]] as const) {
    const response = await handleModelReasoningPolicyRoute({ ...request, readBody: async () => { throw new Error(error); } }, store);
    assert.equal(response?.statusCode, expected);
  }
  fail = true;
  const before = store.snapshot();
  const response = await handleModelReasoningPolicyRoute({ ...request, readBody: async () => ({
    revision: before.revision, policy: { ...before.policy, models: [{ protocol: "codex", model: "new", efforts: ["high"] }] },
  }) }, store);
  assert.equal(response?.statusCode, 500);
  assert.doesNotMatch(JSON.stringify(response), /private|hidden-secret/);
  assert.deepEqual(store.snapshot(), before);
});
