import assert from "node:assert/strict";
import test from "node:test";
import type { ServerMessage } from "./protocol.js";
import {
  finalAnswerFromSessionEvents,
} from "./session-final-answer.js";
import type { SessionTimelineEntry } from "./session-history.js";

function output(
  text: string,
  phase?: string,
  eventType = "item/completed",
): SessionTimelineEntry {
  const message: ServerMessage = {
    type: "session-output",
    sessionId: "session-1",
    timestamp: "2026-08-28T00:00:00.000Z",
    payload: {
      sessionId: "session-1",
      stream: "event",
      eventType,
      jsonPayload: {
        item: {
          type: "agentMessage",
          ...(phase ? { phase } : {}),
          text,
        },
      },
    },
  };
  return { message };
}

test("只返回最近的正式 final_answer 完成事件", () => {
  const result = finalAnswerFromSessionEvents([
    output("处理中", "commentary"),
    output("第一轮结论", "final_answer"),
    output("增量片段", "final_answer", "item/agentMessage/delta"),
    output("最终结论", "final_answer"),
  ]);
  assert.equal(result, "最终结论");
});

test("默认不把未标记阶段的历史消息当作正式回答", () => {
  const entries = [output("旧版回答")];
  assert.equal(finalAnswerFromSessionEvents(entries), undefined);
  assert.equal(finalAnswerFromSessionEvents(entries, {
    allowLegacyFallback: true,
  }), "旧版回答");
});

