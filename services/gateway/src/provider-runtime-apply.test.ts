import test from "node:test";
import assert from "node:assert/strict";
import { applySavedProviderRuntime, providerRuntimeStateFailure } from "./provider-runtime-apply.js";

test("Provider 同步失败不得重启且不暴露底层密钥", async () => {
  let restarted = false;
  const result = await applySavedProviderRuntime(
    async () => { throw new Error("secret-api-key"); },
    async () => { restarted = true; },
  );
  assert.equal(result.applied, false);
  assert.equal(restarted, false);
  assert.doesNotMatch(JSON.stringify(result), /secret-api-key/);
  if (!result.applied) assert.equal(result.stage, "sync");
});

test("Provider 重启失败明确返回未生效，重试可以恢复", async () => {
  let applied = 0;
  const sync = async () => { applied++; };
  const failed = await applySavedProviderRuntime(sync, async () => { throw new Error("restart"); });
  assert.equal(failed.applied, false);
  if (!failed.applied) assert.equal(failed.stage, "restart");
  assert.deepEqual(await applySavedProviderRuntime(sync, async () => {}), { applied: true });
  assert.equal(applied, 2);
});

test("独立实例忙或正在调整返回冲突，停止超时不宣称已生效", () => {
  for (const code of ["codex_provider_runtime_busy", "codex_provider_runtime_changing"]) {
    const result = providerRuntimeStateFailure(new Error(code));
    assert.equal(result?.statusCode, 409);
    assert.match(result?.body.message ?? "", /当前任务/);
  }
  const stopped = providerRuntimeStateFailure(new Error("codex_provider_process_stop_timeout"));
  assert.equal(stopped?.statusCode, 503);
  assert.equal(stopped?.body.runtimeApplied, false);
  assert.equal(providerRuntimeStateFailure(new Error("invalid-config")), undefined);
});
