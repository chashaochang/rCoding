import test from "node:test";
import assert from "node:assert/strict";
import {
  buildConsoleWorkbenchChanges,
  CONSOLE_WORKBENCH_CHANGED_FILE_LIMIT,
  selectPendingSessionActions,
} from "./console-workbench.js";

test("workbench 只保留待处理操作项", () => {
  const actions = [
    { id: "approval-pending", status: "pending" },
    { id: "approval-approved", status: "approved" },
    { id: "input-submitted", status: "submitted" },
  ];

  const pending = selectPendingSessionActions(actions);

  assert.deepEqual(pending, [{ id: "approval-pending", status: "pending" }]);
  assert.notEqual(pending, actions);
});

test("workbench 限制文件卡片但保留全量计数", () => {
  const files = Array.from({ length: 12 }, (_, index) => ({
    path: `${index}.txt`,
    status: "modified" as const,
    insertions: index,
    deletions: 0,
    hasLargeDiff: false,
    summary: `${index} 增 / 0 删`,
    updatedAt: `2026-07-16T00:00:${String(index).padStart(2, "0")}.000Z`,
  }));

  const bounded = buildConsoleWorkbenchChanges({
    files,
    changedFilesCount: files.length,
    insertions: 66,
    deletions: 0,
    hasLargeDiff: false,
    updatedAt: files.at(-1)?.updatedAt,
  });

  assert.equal(bounded.files.length, CONSOLE_WORKBENCH_CHANGED_FILE_LIMIT);
  assert.deepEqual(
    bounded.files.map((file) => file.path),
    files.slice(0, CONSOLE_WORKBENCH_CHANGED_FILE_LIMIT).map((file) => file.path),
  );
  assert.equal(bounded.changedFilesCount, 12);
  assert.equal(bounded.insertions, 66);
});

test("workbench 在千级已处理审批下保持待处理响应规模", () => {
  const approvals = [
    ...Array.from({ length: 1_867 }, (_, index) => ({
      id: `resolved-${index}`,
      status: "approved",
      command: "x".repeat(640),
    })),
    {
      id: "pending-1",
      status: "pending",
      command: "npm test",
    },
  ];

  const pending = selectPendingSessionActions(approvals);
  const historicalBytes = Buffer.byteLength(JSON.stringify(approvals));
  const pendingBytes = Buffer.byteLength(JSON.stringify(pending));

  assert.ok(historicalBytes > 1_000_000);
  assert.equal(pending.length, 1);
  assert.ok(pendingBytes < 1_000);
});
