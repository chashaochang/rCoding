import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  appendHistorySessionEvent,
  mergeHistorySessionEvents,
  mergeLatestSessionEvents,
  mergeOlderSessionEvents,
  olderSessionPageState,
  shouldContinueSessionHistoryBatch,
} from "./console-assets/console-session-history.js";
import {
  applyAgentTimelineMessage,
  createAgentTimelineState,
  mergeLatestAgentTimelinePage,
  resetAgentTimelinePage,
} from "./console-assets/console-agent-timeline-state.js";

const scenarios = JSON.parse(readFileSync(new URL(
  "../../../test/contracts/session_conversation_window_scenarios.json",
  import.meta.url,
), "utf8"));

function event(id: string) {
  const sequence = Number(id.replace(/\D/g, "")) || 1;
  return {
    message: {
      type: "session-output",
      sessionId: "session-1",
      timestamp: `2026-09-29T00:00:${String(sequence).padStart(2, "0")}.000Z`,
      payload: { id, eventType: "contract-event" },
    },
  };
}

function eventIds(entries: Array<{ message?: { payload?: { id?: string } } }>) {
  return entries.map((entry) => entry.message?.payload?.id);
}

function timelineItem(value: {
  id: string;
  firstSequence: number;
  lastSequence: number;
  text: string;
}) {
  return {
    itemId: value.id,
    sessionId: "session-1",
    turnId: `turn-${value.id}`,
    kind: "assistant-message",
    text: value.text,
    status: "completed",
    createdAt: `2026-09-29T00:01:${String(value.firstSequence).padStart(2, "0")}.000Z`,
    firstSequence: value.firstSequence,
    lastSequence: value.lastSequence,
  };
}

test("共享契约：latest 只裁旧侧，历史前插稳定去重", () => {
  const latest = scenarios.latestTrim;
  const latestResult = mergeLatestSessionEvents(
    latest.current.map(event),
    latest.incoming.map(event),
    { maxEntries: latest.maxEntries },
  );
  assert.deepEqual(eventIds(latestResult.events), latest.expected);
  assert.equal(latestResult.trimmedOlder, true);

  const older = scenarios.olderDedupe;
  const olderResult = mergeOlderSessionEvents(
    older.current.map(event),
    older.incoming.map(event),
  );
  assert.deepEqual(eventIds(olderResult.events), older.expected);
});

test("共享契约：历史游标必须严格前移", () => {
  for (const key of ["cursorAdvance", "cursorStalled"]) {
    const scenario = scenarios[key];
    const state = olderSessionPageState(scenario.current, {
      hasMore: scenario.hasMore,
      nextBefore: scenario.next,
    });
    assert.equal(state.hasMore, scenario.expectedHasMore);
    assert.equal(state.nextBefore, scenario.expectedNext);
  }
});

test("共享契约：Timeline 高 sequence 覆盖低 sequence", () => {
  const scenario = scenarios.timelineSequence;
  const state = createAgentTimelineState();
  resetAgentTimelinePage(state, {
    items: scenario.initial.map(timelineItem),
    latestSequence: 3,
  });
  mergeLatestAgentTimelinePage(state, {
    items: scenario.incoming.map(timelineItem),
    latestSequence: 4,
  });

  assert.deepEqual(state.order, scenario.expectedOrder);
  for (const [id, text] of Object.entries(scenario.expectedText)) {
    assert.equal(state.itemsById.get(id)?.text, text);
  }
});

test("共享契约：历史模式实时消息只追加，不裁当前工作集", () => {
  const eventScenario = scenarios.historyRealtime;
  const entries = eventScenario.initial.map(event);
  const appendResult = appendHistorySessionEvent(entries, event(eventScenario.incoming));
  assert.equal(appendResult.appended, true);
  assert.deepEqual(eventIds(appendResult.events), eventScenario.expected);

  const timelineScenario = scenarios.historyTimelineRealtime;
  const state = createAgentTimelineState({ maxItems: timelineScenario.maxItems });
  resetAgentTimelinePage(state, {
    items: timelineScenario.initial.map((id: string, index: number) => timelineItem({
      id,
      firstSequence: index + 1,
      lastSequence: index + 1,
      text: id,
    })),
  });
  applyAgentTimelineMessage(state, {
    type: "session-timeline",
    payload: {
      sequence: 4,
      items: [timelineItem({ id: timelineScenario.incoming, firstSequence: 4, lastSequence: 4, text: "t4" })],
    },
  }, { keepOlder: true });
  assert.deepEqual(state.order, timelineScenario.expected);
});

test("共享契约：空展示页续读最多五页，回到底部才释放历史模式", () => {
  const batch = scenarios.autoChain;
  assert.equal(shouldContinueSessionHistoryBatch({
    active: true,
    hasMore: true,
    hasCursor: true,
    loadedPages: batch.continueAtLoadedPages,
    scrollTop: 0,
  }), true);
  assert.equal(shouldContinueSessionHistoryBatch({
    active: true,
    hasMore: true,
    hasCursor: true,
    loadedPages: batch.stopAtLoadedPages,
    scrollTop: 0,
  }), false);

});

test("共享契约：返回最新后的快照继续合并，保留已经加载的历史", () => {
  const scenario = scenarios.returnToLatest;
  const result = mergeHistorySessionEvents(scenario.current.map(event), scenario.incoming.map(event));
  assert.deepEqual(eventIds(result.events), scenario.expected);
});
