import assert from "node:assert/strict";
import test from "node:test";
import type { ApprovalRequest, ApprovalRule } from "./approval.js";
import type { RemoteSession } from "./session.js";
import { migratePiApprovalRules, piApprovalMethod } from "./pi-agent-approval-policy.js";

const scope = "a".repeat(64);
const session = { id: "session", provider: "pi-agent", providerConfigId: "provider-one",
  providerSessionId: "native-session", workspacePath: "/tmp/workspace" } as RemoteSession;
const rule: ApprovalRule = { id: "rule", workspacePath: session.workspacePath,
  requestMethod: `pi-agent/read/${scope}`, createdAt: "2026-10-28T09:46:00.000Z" };
const event = { type: "approval-requested", sessionId: session.id, providerSessionId: session.providerSessionId,
  backendRequestId: "request", toolName: "read", approvalScope: scope };
const approval: ApprovalRequest = { id: "approval", sessionId: session.id, threadId: session.providerSessionId,
  backendRequestId: "request", summary: "PI Agent read 请求授权", reason: "", source: "event",
  requestMethod: rule.requestMethod, status: "approved", decisionNote: "always-approved-for-workspace",
  createdAt: rule.createdAt, rawEvent: JSON.stringify(event) };

test("Pi 新授权键只绑定 Provider 和工具，编码后不能发生路径碰撞", () => {
  assert.equal(piApprovalMethod("provider-one", "read"), "pi-agent/provider/provider-one/tool/read");
  assert.notEqual(piApprovalMethod("provider-one", "read"), piApprovalMethod("provider-two", "read"));
  assert.notEqual(piApprovalMethod("provider-one", "read"), piApprovalMethod("provider-one", "bash"));
  assert.notEqual(piApprovalMethod("a/tool/b", "c"), piApprovalMethod("a", "b/tool/c"));
  for (const id of ["", " ", "bad\nvalue", "a".repeat(257)]) assert.equal(piApprovalMethod(id, "read"), undefined);
});

test("Pi 旧总是允许规则由审批和会话绑定迁移，保留ID及来源摘要且幂等", () => {
  const original = structuredClone({ rule, approval, session });
  const result = migratePiApprovalRules([rule], [approval], [session]);
  assert.equal(result.changed, true);
  assert.equal(result.migrated, 1);
  assert.deepEqual(result.rules, [{ ...rule, requestMethod: piApprovalMethod("provider-one", "read") }]);
  assert.deepEqual({ rule, approval, session }, original);
  assert.equal(migratePiApprovalRules(result.rules, [approval], [session]).changed, false);
});

test("Pi 同项目不同参数的旧规则合并，其他项目和 Provider 保持隔离", () => {
  const otherScope = "b".repeat(64);
  const otherRule = { ...rule, id: "other", requestMethod: `pi-agent/read/${otherScope}` };
  const otherApproval = { ...approval, id: "other-approval", requestMethod: otherRule.requestMethod,
    rawEvent: JSON.stringify({ ...event, approvalScope: otherScope }) };
  const secondSession = { ...session, id: "session-two", providerConfigId: "provider-two" };
  const thirdSession = { ...session, id: "session-three", workspacePath: "/tmp/another" };
  const secondRule = { ...rule, id: "second", requestMethod: `pi-agent/bash/${otherScope}` };
  const secondApproval = { ...approval, id: "second", sessionId: secondSession.id,
    requestMethod: secondRule.requestMethod, rawEvent: JSON.stringify({ ...event, sessionId: secondSession.id,
      toolName: "bash", approvalScope: otherScope }) };
  const thirdRule = { ...rule, id: "third", workspacePath: thirdSession.workspacePath };
  const thirdApproval = { ...approval, id: "third", sessionId: thirdSession.id,
    rawEvent: JSON.stringify({ ...event, sessionId: thirdSession.id }) };
  const result = migratePiApprovalRules([rule, otherRule, secondRule, thirdRule],
    [approval, otherApproval, secondApproval, thirdApproval], [session, secondSession, thirdSession]);
  assert.equal(result.rules.length, 3);
  assert.equal(result.migrated, 4);
  assert.deepEqual(new Set(result.rules.map(r => `${r.workspacePath}:${r.requestMethod}`)), new Set([
    `${session.workspacePath}:${piApprovalMethod("provider-one", "read")}`,
    `${session.workspacePath}:${piApprovalMethod("provider-two", "bash")}`,
    `${thirdSession.workspacePath}:${piApprovalMethod("provider-one", "read")}`,
  ]));
});

test("Pi 旧规则证据缺失、普通允许、拒绝、损坏事件及作用域冲突均保持原精确范围", () => {
  const invalidApprovals: ApprovalRequest[] = [
    { ...approval, status: "pending" }, { ...approval, status: "rejected" },
    { ...approval, decisionNote: undefined }, { ...approval, rawEvent: undefined },
    { ...approval, rawEvent: "{" }, { ...approval, rawEvent: " ".repeat(65537) },
    { ...approval, rawEvent: JSON.stringify({ ...event, approvalScope: "b".repeat(64) }) },
    { ...approval, rawEvent: JSON.stringify({ ...event, sessionId: "another" }) },
    { ...approval, rawEvent: JSON.stringify({ ...event, toolName: "bash" }) },
    { ...approval, rawEvent: JSON.stringify({ ...event, providerConfigId: "provider-two" }) },
  ];
  for (const candidate of invalidApprovals) {
    assert.deepEqual(migratePiApprovalRules([rule], [candidate], [session]).rules, [rule]);
  }
  for (const sessions of [[], [{ ...session, provider: "codex" }], [{ ...session, providerConfigId: undefined }]]) {
    assert.deepEqual(migratePiApprovalRules([rule], [approval], sessions as RemoteSession[]).rules, [rule]);
  }
  const conflictSession = { ...session, id: "conflict", providerConfigId: "other" };
  const conflictApproval = { ...approval, sessionId: conflictSession.id,
    rawEvent: JSON.stringify({ ...event, sessionId: conflictSession.id }) };
  assert.deepEqual(migratePiApprovalRules([rule], [approval, conflictApproval], [session, conflictSession]).rules, [rule]);
});
