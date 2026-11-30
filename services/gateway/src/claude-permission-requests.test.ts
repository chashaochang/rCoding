import assert from "node:assert/strict";
import test from "node:test";
import type { CanUseTool, PermissionUpdate } from "@anthropic-ai/claude-agent-sdk";
import { ClaudePermissionRequests } from "./claude-permission-requests.js";

type Options = Parameters<CanUseTool>[2];
const suggestions: PermissionUpdate[] = [{ type: "addRules", rules: [{ toolName: "Bash", ruleContent: "pwd" }], behavior: "allow", destination: "session" }];
function options(extra: Partial<Options> = {}): Options {
  return { signal: new AbortController().signal, toolUseID: "tool-1", suggestions, ...extra };
}

for (const remember of [false, true]) {
  test(`Claude 审批${remember ? "记住" : "单次"}仅回传对应 SDK 决策`, async () => {
    const requests = new ClaudePermissionRequests();
    let id = "";
    const result = requests.wait("s", "t", { command: "pwd" }, options(), (key, decisions) => {
      id = key;
      assert.deepEqual(decisions, ["approved", "always", "rejected"]);
    }, () => assert.fail("批准不应关闭卡片"));
    assert.equal(requests.resolve(id, "approved", remember), true);
    assert.equal(requests.resolve(id, "approved", remember), false);
    assert.deepEqual(await result, { behavior: "allow", updatedInput: { command: "pwd" },
      ...(remember ? { updatedPermissions: suggestions } : {}) });
  });
}

for (const extra of [{ suggestions: [] }, { suppressAlwaysAllowRule: true }]) {
  test(`Claude 不支持记住时禁止长期批准 ${JSON.stringify(extra)}`, async () => {
    const requests = new ClaudePermissionRequests();
    let id = "";
    const result = requests.wait("s", "t", {}, options(extra), (key, decisions) => {
      id = key;
      assert.deepEqual(decisions, ["approved", "rejected"]);
    }, () => {});
    assert.equal(requests.resolve(id, "approved", true), false);
    assert.equal(requests.resolve(id, "rejected"), true);
    assert.equal((await result).behavior, "deny");
  });
}

test("Claude abort 和轮次关闭隔离回调，相同工具 ID 不串答", async () => {
  const requests = new ClaudePermissionRequests();
  const abort = new AbortController();
  const ids: string[] = [], closed: string[] = [];
  const a = requests.wait("s1", "t", {}, options({ signal: abort.signal }), id => ids.push(id), id => closed.push(id));
  const b = requests.wait("s2", "t", {}, options(), id => ids.push(id), id => closed.push(id));
  assert.notEqual(ids[0], ids[1]);
  abort.abort();
  assert.equal((await a).behavior, "deny");
  assert.equal(requests.resolve(ids[0]!, "approved"), false);
  requests.closeTurn("s1", "t");
  assert.deepEqual(closed, [ids[0]]);
  requests.closeTurn("s2", "t");
  assert.equal((await b).behavior, "deny");
  assert.deepEqual(closed, ids);
});

test("Claude 权限队列限制128项且失败投递不遗留请求", async () => {
  const requests = new ClaudePermissionRequests();
  const pending = Array.from({ length: 128 }, () => requests.wait("s", "t", {}, options(), () => {}, () => {}));
  const overflow = await requests.wait("s", "t", {}, options(), () => assert.fail(), () => {});
  assert.equal(overflow.behavior, "deny");
  requests.closeTurn("s", "t");
  assert.equal((await Promise.all(pending)).every(result => result.behavior === "deny"), true);
  let id = "", closes = 0;
  const failed = await requests.wait("s", "t", {}, options(), key => { id = key; throw new Error("delivery"); }, () => { closes++; });
  assert.equal(failed.behavior, "deny");
  assert.equal(closes, 1);
  assert.equal(requests.resolve(id, "approved"), false);
});

test("Claude 权限超时关闭卡片且不能迟到批准", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const requests = new ClaudePermissionRequests();
  let id = "", closes = 0;
  const result = requests.wait("s", "t", {}, options(), key => { id = key; }, () => { closes++; });
  t.mock.timers.tick(10 * 60 * 1000);
  assert.equal((await result).behavior, "deny");
  assert.equal(closes, 1);
  assert.equal(requests.resolve(id, "approved"), false);
});
