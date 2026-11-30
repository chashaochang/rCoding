import assert from "node:assert/strict";
import test from "node:test";
import { normalizeSessionMemoryCitation } from "./session-memory-citation.js";

test("记忆引用限制规模并隐藏本地路径", () => {
  const payload = normalizeSessionMemoryCitation("session-1", {
    turnId: "turn-1",
    item: {
      id: "item-1",
      type: "agentMessage",
      memoryCitation: {
        entries: Array.from({ length: 12 }, (_, index) => ({
          path: `/Users/alice/.codex/memories/project-${index}.md`,
          note: index === 0
            ? "参考 /Users/alice/work/private/repo 和 CODEX_HOME/secret"
            : `第 ${index + 1} 条记忆 ${"x".repeat(300)}`,
        })),
        threadIds: Array.from({ length: 30 }, (_, index) => `thread-${index}`),
      },
    },
  });

  assert.ok(payload);
  assert.equal(payload.entries.length, 8);
  assert.equal(payload.sourceThreadCount, 20);
  assert.equal(payload.entries[1]?.note.length, 240);
  const serialized = JSON.stringify(payload);
  assert.doesNotMatch(serialized, /Users\/alice|CODEX_HOME|\.codex|thread-0/);
});

test("无有效摘要时不生成记忆引用事件", () => {
  assert.equal(
    normalizeSessionMemoryCitation("session-1", {
      turnId: "turn-1",
      item: {
        id: "item-1",
        type: "agentMessage",
        memoryCitation: {
          entries: [{ path: "memory.md", note: "   " }],
          threadIds: [],
        },
      },
    }),
    undefined,
  );
});
