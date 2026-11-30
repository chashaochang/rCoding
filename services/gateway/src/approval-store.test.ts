import test from "node:test";
import assert from "node:assert/strict";
import type { ApprovalRule } from "./approval.js";
import { ApprovalStore } from "./approval-store.js";

test("自动授权规则按同项目同请求类型匹配，不再要求命令完全一致", () => {
  const store = new ApprovalStore();

  store.createRule({
    workspacePath: "/data/remote_vibecoding_app",
    requestMethod: "item/commandExecution/requestApproval",
    command: "/bin/bash -lc 'git status'",
  });

  const matched = store.findMatchingRule({
    workspacePath: "/data/remote_vibecoding_app",
    requestMethod: "item/commandExecution/requestApproval",
    command: "/bin/bash -lc 'npm run build'",
  });

  assert.ok(matched);
  assert.equal(matched.workspacePath, "/data/remote_vibecoding_app");
  assert.equal(matched.requestMethod, "item/commandExecution/requestApproval");
  assert.equal(matched.commandPreview, "/bin/bash -lc 'git status'");
});

test("自动授权规则匹配前会规范化工作区路径", () => {
  const store = new ApprovalStore();

  store.createRule({
    workspacePath: "/tmp/../tmp",
    requestMethod: "item/commandExecution/requestApproval",
    command: "pwd",
  });

  const matched = store.findMatchingRule({
    workspacePath: "/tmp/",
    requestMethod: "item/commandExecution/requestApproval",
    command: "ls",
  });

  assert.ok(matched);
  assert.equal(matched.workspacePath, "/tmp");
});

test("自动授权规则仍然按请求类型隔离，避免文件变更与命令执行互相误命中", () => {
  const store = new ApprovalStore();

  store.createRule({
    workspacePath: "/data/remote_vibecoding_app",
    requestMethod: "item/fileChange/requestApproval",
  });

  const matched = store.findMatchingRule({
    workspacePath: "/data/remote_vibecoding_app",
    requestMethod: "item/commandExecution/requestApproval",
    command: "/bin/bash -lc 'npm test'",
  });

  assert.equal(matched, undefined);
});

test("自动授权规则会保存可读命令摘要，便于诊断页直接识别规则来源", () => {
  const store = new ApprovalStore();
  const command = "/bin/bash -lc 'npm run build -- --mode production'";

  const rule = store.createRule({
    workspacePath: "/data/remote_vibecoding_app",
    requestMethod: "item/commandExecution/requestApproval",
    command,
  });

  assert.equal(rule.commandPreview, command);
});

test("加载历史自动授权规则时按真实生效范围去重并持久化迁移", () => {
  const persistedSnapshots: ApprovalRule[][] = [];
  const store = new ApprovalStore(
    [],
    [
      {
        id: "rule-old-complete",
        workspacePath: "/data/project/../project",
        requestMethod: "item/commandExecution/requestApproval",
        commandPreview: "npm test",
        createdAt: "2026-05-20T08:00:00.000Z",
      },
      {
        id: "rule-new-empty",
        workspacePath: "/data/project",
        requestMethod: "item/commandExecution/requestApproval",
        createdAt: "2026-05-21T08:00:00.000Z",
      },
      {
        id: "rule-new-complete",
        workspacePath: "/data/project/",
        requestMethod: "item/commandExecution/requestApproval",
        commandPreview: "npm run build",
        createdAt: "2026-05-22T08:00:00.000Z",
      },
    ],
    undefined,
    (rules) => persistedSnapshots.push(rules),
  );

  assert.deepEqual(store.listRules(), [
    {
      id: "rule-new-complete",
      workspacePath: "/data/project",
      requestMethod: "item/commandExecution/requestApproval",
      commandPreview: "npm run build",
      createdAt: "2026-05-22T08:00:00.000Z",
    },
  ]);
  assert.equal(persistedSnapshots.length, 1);
  assert.deepEqual(persistedSnapshots[0], store.listRules());
});

test("相同后端请求重复到达时复用待处理授权并补齐字段", () => {
  const store = new ApprovalStore();
  const first = store.createApproval({
    sessionId: "session-1",
    backendRequestId: 7,
    summary: "需要授权",
    reason: "",
    source: "event",
    requestMethod: "item/commandExecution/requestApproval",
  });

  const repeated = store.createApproval({
    sessionId: "session-1",
    backendRequestId: 7,
    summary: "执行测试命令",
    reason: "需要访问工作区",
    source: "event",
    requestMethod: "item/commandExecution/requestApproval",
    command: "npm test",
    cwd: "/data/project",
  });

  assert.equal(repeated.id, first.id);
  assert.equal(store.listApprovalsBySession("session-1").length, 1);
  assert.equal(repeated.summary, "执行测试命令");
  assert.equal(repeated.command, "npm test");
  assert.equal(repeated.cwd, "/data/project");
});

test("缺少后端请求 ID 时使用会话上下文复用待处理授权", () => {
  const store = new ApprovalStore();
  const input = {
    sessionId: "session-1",
    threadId: "thread-1",
    turnId: "turn-1",
    itemId: "item-1",
    summary: "修改文件",
    reason: "需要写入",
    source: "event" as const,
    requestMethod: "item/fileChange/requestApproval",
  };

  const first = store.createApproval(input);
  const repeated = store.createApproval({
    ...input,
    command: "apply_patch",
  });

  assert.equal(repeated.id, first.id);
  assert.equal(store.listApprovalsBySession("session-1").length, 1);
  assert.equal(repeated.command, "apply_patch");
});

test("自动授权规则去重可线性处理千条历史输入", () => {
  const rules = Array.from({ length: 1000 }, (_, index): ApprovalRule => ({
    id: `rule-${index}`,
    workspacePath: `/data/project-${index % 25}`,
    requestMethod: index % 2 === 0
      ? "item/commandExecution/requestApproval"
      : "item/fileChange/requestApproval",
    commandPreview: `command-${index}`,
    createdAt: new Date(Date.UTC(2026, 4, 20, 0, 0, index)).toISOString(),
  }));

  const store = new ApprovalStore([], rules);

  assert.equal(store.listRules().length, 50);
});
