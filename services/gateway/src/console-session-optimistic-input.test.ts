import test from "node:test";
import assert from "node:assert/strict";
import {
  createOptimisticSessionInputEntry,
  isOptimisticSessionInputEntry,
  mergeSessionSnapshotWithOptimisticInputs,
  reconcileOptimisticSessionInput,
  removeOptimisticSessionInput,
  updateOptimisticSessionInputAttachments,
} from "./console-assets/console-session-optimistic-input.js";

function realUserInput(
  prompt = "继续",
  timestamp = "2026-07-16T00:00:01.000Z",
) {
  return {
    type: "session-user-input",
    sessionId: "session-1",
    timestamp,
    payload: {
      sessionId: "session-1",
      prompt,
      attachments: [
        {
          originalName: "note.txt",
          relativePath: ".rcodex/attachments/note.txt",
          size: 12,
        },
      ],
      workspaceFileRefs: [{ name: "a.ts", path: "src/a.ts", size: 20 }],
    },
  };
}

test("真实用户输入替换匹配的乐观消息且不重复", () => {
  let entries = [
    createOptimisticSessionInputEntry({
      id: "local-1",
      sessionId: "session-1",
      prompt: "继续",
      timestamp: "2026-07-16T00:00:00.000Z",
      workspaceFileRefs: [{ name: "a.ts", path: "src/a.ts", size: 20 }],
    }),
  ];
  entries = updateOptimisticSessionInputAttachments(entries, "local-1", [
    {
      originalName: "note.txt",
      relativePath: ".rcodex/attachments/note.txt",
      size: 12,
    },
  ]);

  const realMessage = realUserInput();
  const result = reconcileOptimisticSessionInput(entries, realMessage);

  assert.equal(result.matched, true);
  assert.equal(result.entries.length, 1);
  assert.equal(result.entries[0]?.message.timestamp, realMessage.timestamp);
  assert.equal(isOptimisticSessionInputEntry(result.entries[0]), false);
});

test("乐观输入按上下文区分相同 prompt", () => {
  const optimistic = createOptimisticSessionInputEntry({
    id: "local-1",
    sessionId: "session-1",
    prompt: "继续",
    timestamp: "2026-07-16T00:00:00.000Z",
    workspaceFileRefs: [{ name: "b.ts", path: "src/b.ts", size: 20 }],
  });

  const result = reconcileOptimisticSessionInput(
    [optimistic],
    realUserInput(),
  );

  assert.equal(result.matched, false);
  assert.equal(isOptimisticSessionInputEntry(result.entries[0]), true);
});

test("快照保留未确认乐观输入并移除已确认副本", () => {
  const oldEntry = {
    message: {
      type: "session-status",
      sessionId: "session-1",
      timestamp: "2026-07-15T23:59:59.000Z",
      payload: { sessionId: "session-1", status: "running" },
    },
  };
  let optimistic = createOptimisticSessionInputEntry({
    id: "local-1",
    sessionId: "session-1",
    prompt: "继续",
    timestamp: "2026-07-16T00:00:00.000Z",
    workspaceFileRefs: [{ name: "a.ts", path: "src/a.ts", size: 20 }],
  });
  [optimistic] = updateOptimisticSessionInputAttachments(
    [optimistic],
    "local-1",
    realUserInput().payload.attachments,
  );

  const pendingSnapshot = mergeSessionSnapshotWithOptimisticInputs(
    [oldEntry, optimistic],
    [oldEntry],
  );
  assert.equal(pendingSnapshot.length, 2);
  assert.equal(isOptimisticSessionInputEntry(pendingSnapshot[1]), true);

  const confirmedSnapshot = mergeSessionSnapshotWithOptimisticInputs(
    [oldEntry, optimistic],
    [oldEntry, { message: realUserInput() }],
  );
  assert.equal(confirmedSnapshot.length, 2);
  assert.equal(
    confirmedSnapshot.filter(isOptimisticSessionInputEntry).length,
    0,
  );
});

test("失败时可按本地 ID 删除乐观输入", () => {
  const optimistic = createOptimisticSessionInputEntry({
    id: "local-1",
    sessionId: "session-1",
    prompt: "继续",
    timestamp: "2026-07-16T00:00:00.000Z",
  });

  assert.deepEqual(removeOptimisticSessionInput([optimistic], "local-1"), []);
});
