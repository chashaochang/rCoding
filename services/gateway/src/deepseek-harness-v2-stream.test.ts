import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { HarnessV2Socket, type HarnessSocket, type HarnessStreamState } from "./deepseek-harness-v2-stream.js";

function transport() {
  const raw = new EventEmitter() as EventEmitter & HarnessSocket;
  const sent: any[] = [];
  raw.readyState = 1;
  raw.send = (text, callback) => { sent.push(JSON.parse(text)); callback?.(); };
  raw.close = () => { raw.readyState = 3; raw.emit("close"); };
  const socket = new HarnessV2Socket(raw, 100);
  const messages: any[] = [];
  socket.on("message", (value) => messages.push(JSON.parse(value).payload));
  raw.emit("open");
  const item = (streamId: string, value: unknown) => raw.emit("message", JSON.stringify({ type: "item", streamId, value }));
  assert.equal(socket.readyState, 0);
  item(sent[0].streamId, { type: "ready", clientId: "client" });
  assert.equal(socket.readyState, 1);
  return { raw, sent, socket, messages, item };
}

test("DSH follow 首次只记快照边界；重连补齐未送达文本且保留相同文本块", async () => {
  const first = transport();
  const state: HarnessStreamState = {};
  const ready = first.socket.followSession("native", state);
  const id = first.sent.at(-1).streamId;
  first.item(id, { type: "snapshot", cursor: 10, records: [{ type: "event", event: {
    seq: 10, type: "turn/end", data: { reason: { kind: "completed" } },
  } }], hasMore: true });
  await ready;
  assert.deepEqual(first.messages.map((e) => e.type), ["session/baseline"]);
  first.item(id, { type: "assistant-stream", frame: { type: "start", attemptId: "attempt", turn: 2, step: 1 } });
  for (const index of [0, 1, 1]) first.item(id, { type: "assistant-stream", frame: {
    type: "chunk", attemptId: "attempt", index, chunk: { type: "text-delta", text: "哈" },
  } });
  first.socket.close();
  const second = transport();
  const resumed = second.socket.followSession("native", state, 10);
  const resumedId = second.sent.at(-1).streamId;
  second.item(resumedId, { type: "snapshot", cursor: 11, records: [{ type: "event", event: {
    seq: 11, type: "turn/start", data: { turn: 2 },
  } }], hasMore: true, assistantStream: { activeAttempt: {
    attemptId: "attempt", turn: 2, step: 1, nextIndex: 3,
    stream: [{ type: "text-chunks", index: 0, texts: ["哈", "哈", "哈"] }],
  } } });
  await resumed;
  second.item(resumedId, { type: "assistant-stream", frame: {
    type: "chunk", attemptId: "attempt", index: 3, chunk: { type: "text-delta", text: "哈" },
  } });
  const chunks = [...first.messages, ...second.messages].filter((e) => e.event?.type === "assistant/chunk");
  assert.deepEqual(chunks.map((e) => e.event.data.index), [0, 1, 2, 3]);
  assert.equal(chunks.map((e) => e.event.data.chunk.text).join(""), "哈哈哈哈");
  second.socket.unfollowSession("native");
  assert.equal(second.sent.at(-1).type, "cancel");
  second.socket.close();
});

test("DSH 重连缺口、超量历史和快照缺失明确失败", async () => {
  for (const snapshot of [
    { cursor: 12, records: [{ type: "event", event: { seq: 12 } }], hasMore: true },
    { cursor: 9, records: [], hasMore: false },
    { cursor: 1012, records: Array.from({ length: 1002 }, (_, i) => ({ type: "event", event: { seq: 11 + i } })), hasMore: false },
  ]) {
    const view = transport();
    const promise = view.socket.followSession("native", {}, 10);
    view.item(view.sent.at(-1).streamId, { type: "snapshot", ...snapshot });
    await assert.rejects(promise, /上限|序号/);
    assert.equal(view.sent.at(-1).type, "cancel");
    view.socket.close();
  }
  const view = transport();
  await assert.rejects(view.socket.followSession("native", {}), /订阅超时/);
  view.socket.close();
});

test("DSH follow 异常结束和正文帧缺口释放单会话订阅", async () => {
  const view = transport();
  const failures: string[] = [];
  view.socket.on("session-error", (id, error) => failures.push(`${id}:${error.message}`));
  const promise = view.socket.followSession("native", {});
  const id = view.sent.at(-1).streamId;
  view.item(id, { type: "snapshot", cursor: 0, records: [], hasMore: false });
  await promise;
  view.item(id, { type: "assistant-stream", frame: { type: "start", attemptId: "a", turn: 1, step: 1 } });
  view.item(id, { type: "assistant-stream", frame: { type: "chunk", attemptId: "a", index: 2, chunk: {} } });
  assert.match(failures[0]!, /native:.*不连续/);
  const next = view.socket.followSession("other", {});
  view.raw.emit("message", JSON.stringify({ type: "error", streamId: view.sent.at(-1).streamId, error: {} }));
  await assert.rejects(next, /异常结束/);
  assert.equal(view.socket.readyState, 1);
  view.socket.close();
});
