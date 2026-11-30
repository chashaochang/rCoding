import test from "node:test";
import assert from "node:assert/strict";
import type { ServerMessage } from "./protocol.js";
import type { SessionTimelineEntry } from "./session-history.js";
import {
  collectSessionEventTurnIds,
  enrichSessionEventPageWithTurnFiles,
} from "./session-event-turn-file-metadata.js";

function entry(message: ServerMessage): SessionTimelineEntry {
  return { message };
}

function output(turnId: string): SessionTimelineEntry {
  return entry({
    type: "session-output",
    sessionId: "session-1",
    timestamp: "2026-09-29T08:00:00.000Z",
    payload: {
      sessionId: "session-1",
      stream: "event",
      eventType: "item/completed",
      jsonPayload: {
        turnId,
        item: {
          id: `message-${turnId}`,
          type: "agentMessage",
          text: "完成",
        },
      },
    },
  });
}

function payloadTurn(turnId: string): SessionTimelineEntry {
  return entry({
    type: "session-plan-updated",
    sessionId: "session-1",
    timestamp: "2026-09-29T08:00:01.000Z",
    payload: {
      sessionId: "session-1",
      turnId,
      plan: [],
    },
  });
}

function timeline(...turnIds: string[]): SessionTimelineEntry {
  return entry({
    type: "session-timeline",
    sessionId: "session-1",
    timestamp: "2026-09-29T08:00:02.000Z",
    payload: {
      sessionId: "session-1",
      sequence: 3,
      items: turnIds.map((turnId, index) => ({
        itemId: `timeline-${index}`,
        sessionId: "session-1",
        turnId,
        kind: "assistant-message",
        text: "完成",
        status: "completed",
        createdAt: "2026-09-29T08:00:02.000Z",
        updatedAt: "2026-09-29T08:00:02.000Z",
        firstSequence: index + 1,
        lastSequence: index + 1,
      })),
    },
  });
}

test("客户端事件页只提取页内去重轮次", () => {
  const turnIds = collectSessionEventTurnIds([
    output("turn-1"),
    output("turn-1"),
    payloadTurn(" turn-2 "),
    payloadTurn(""),
    timeline("turn-2", "turn-3", ""),
  ]);

  assert.deepEqual([...turnIds], ["turn-1", "turn-2", "turn-3"]);
});

test("事件页文件摘要只查询当前页轮次并保留分页字段", async () => {
  const requestedCounts: string[][] = [];
  const requestedChanges: string[][] = [];
  const page = {
    events: [output("turn-1"), payloadTurn("turn-2")],
    hasMore: true,
    nextBefore: "2026-09-29T07:59:00.000Z",
    nextAfter: "",
  };

  const enriched = await enrichSessionEventPageWithTurnFiles(page, {
    getTurnFileCounts: async (turnIds) => {
      requestedCounts.push([...turnIds]);
      return { "turn-1": 2 };
    },
    getTurnFileChanges: async (turnIds) => {
      requestedChanges.push([...turnIds]);
      return {
        "turn-1": {
          files: [{
            path: "src/a.ts",
            status: "modified",
            insertions: 2,
            deletions: 1,
            updatedAt: "2026-09-29T08:00:00.000Z",
          }],
          totalCount: 2,
          truncated: true,
        },
      };
    },
  });

  assert.deepEqual(requestedCounts, [["turn-1", "turn-2"]]);
  assert.deepEqual(requestedChanges, [["turn-1", "turn-2"]]);
  assert.equal(requestedCounts.flat().includes("turn-outside"), false);
  assert.deepEqual(enriched.turnFileCounts, { "turn-1": 2 });
  assert.equal(
    enriched.turnFileChanges["turn-1"]?.files[0]?.path,
    "src/a.ts",
  );
  assert.equal(enriched.hasMore, true);
  assert.equal(enriched.nextBefore, "2026-09-29T07:59:00.000Z");
  assert.equal(enriched.events, page.events);
});

test("空事件页不会触发逐轮索引查询", async () => {
  let calls = 0;
  const enriched = await enrichSessionEventPageWithTurnFiles({
    events: [],
    hasMore: false,
    nextBefore: "",
    nextAfter: "",
  }, {
    getTurnFileCounts: async () => {
      calls += 1;
      return {};
    },
    getTurnFileChanges: async () => {
      calls += 1;
      return {};
    },
  });

  assert.equal(calls, 0);
  assert.deepEqual(enriched.turnFileCounts, {});
  assert.deepEqual(enriched.turnFileChanges, {});
});
