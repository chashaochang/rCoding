import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";

export interface HarnessSocket {
  readyState: number;
  on(event: string, listener: (...args: any[]) => void): HarnessSocket;
  send(payload: string, callback?: (error?: Error) => void): void;
  close(): void;
}

export interface HarnessStreamState {
  attempt?: { id: string; turn: number; step: number; nextIndex: number };
}

interface Follow {
  id: string;
  sessionId: string;
  state: HarnessStreamState;
  sinceSeq?: number;
  ready: boolean;
  promise: Promise<void>;
  resolve(): void;
  reject(error: Error): void;
  timer: ReturnType<typeof setTimeout>;
}

const MAX_REPLAY_EVENTS = 1_000;
export const HARNESS_MAX_FRAME_BYTES = 8 * 1024 * 1024;

/** 将 DSH 0.2 的多路 Remote 流接入既有业务事件；订阅确认早于 prompt。 */
export class HarnessV2Socket extends EventEmitter implements HarnessSocket {
  private readonly eventsId = randomUUID();
  private readonly follows = new Map<string, Follow>();
  private opened = false;
  clientId?: string;

  constructor(private readonly socket: HarnessSocket, private readonly timeoutMs: number) {
    super();
    socket.on("open", () => this.send(JSON.stringify({
      type: "open", streamId: this.eventsId, endpoint: "$events", payload: { args: {} },
    })));
    socket.on("message", (raw: unknown) => this.receive(raw));
    socket.on("error", (error: unknown) => this.emit("error", error));
    socket.on("close", () => {
      this.opened = false;
      for (const follow of this.follows.values()) {
        clearTimeout(follow.timer);
        follow.reject(new Error("DSH 会话订阅连接中断。"));
      }
      this.follows.clear();
      this.emit("close");
    });
  }

  get readyState(): number { return this.opened ? this.socket.readyState : this.socket.readyState === 3 ? 3 : 0; }
  send(payload: string, callback?: (error?: Error) => void): void { this.socket.send(payload, callback); }
  close(): void { this.socket.close(); }

  followSession(sessionId: string, state: HarnessStreamState, sinceSeq?: number): Promise<void> {
    const existing = [...this.follows.values()].find((entry) => entry.sessionId === sessionId);
    if (existing) return existing.promise;
    if (this.readyState !== 1) return Promise.reject(new Error("DSH 事件连接尚未就绪。"));
    let resolve!: () => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no; });
    const id = randomUUID();
    const follow: Follow = {
      id, sessionId, state, sinceSeq, ready: false, promise, resolve, reject,
      timer: setTimeout(() => this.failFollow(id, new Error("DSH 会话订阅超时。")), this.timeoutMs),
    };
    this.follows.set(id, follow);
    this.send(JSON.stringify({ type: "open", streamId: id, endpoint: "session/follow", payload: {
      args: { request: { address: { kind: "session", sessionId }, assistantStream: true,
        maxMessages: sinceSeq === undefined ? 1 : MAX_REPLAY_EVENTS } },
    } }), (error) => { if (error) this.failFollow(id, new Error("DSH 会话订阅发送失败。")); });
    return promise;
  }

  unfollowSession(sessionId: string): void {
    for (const follow of this.follows.values()) {
      if (follow.sessionId !== sessionId) continue;
      clearTimeout(follow.timer);
      this.follows.delete(follow.id);
      follow.reject(new Error("DSH 会话订阅已结束。"));
      if (this.socket.readyState === 1) this.send(JSON.stringify({ type: "cancel", streamId: follow.id }));
    }
  }

  private receive(raw: unknown): void {
    let envelope: Record<string, any>;
    try {
      const text = Buffer.isBuffer(raw) ? raw.toString("utf8") : String(raw);
      if (Buffer.byteLength(text) > HARNESS_MAX_FRAME_BYTES) throw new Error("oversized_frame");
      envelope = JSON.parse(text);
      if (!envelope || typeof envelope !== "object") throw new Error("invalid_frame");
    } catch {
      this.emit("error", new Error("DSH 事件帧无效或超过读取上限。"));
      this.close();
      return;
    }
    if (envelope.streamId === this.eventsId) {
      if (envelope.type === "error" || envelope.type === "end") {
        this.emit("error", new Error("DSH 全局事件订阅失败。")); this.close(); return;
      }
      const value = envelope.value;
      if (envelope.type !== "item" || !value) return;
      if (value.type === "ready" && typeof value.clientId === "string" && !this.opened) {
        this.clientId = value.clientId; this.opened = true; this.emit("open");
      } else if (this.opened) this.emit("remote-event", value);
      return;
    }
    const follow = this.follows.get(envelope.streamId);
    if (!follow) return;
    if (envelope.type === "error" || envelope.type === "end") {
      this.failFollow(follow.id, new Error("DSH 会话订阅异常结束，请重新连接。")); return;
    }
    if (envelope.type !== "item" || !envelope.value) return;
    try {
      const value = envelope.value;
      if (value.type === "snapshot" && !follow.ready) this.snapshot(follow, value);
      else if (follow.ready && value.type === "event") this.sessionEvent(follow, value.event);
      else if (follow.ready && value.type === "assistant-stream") this.assistantFrame(follow, value.frame);
    } catch (error) {
      this.failFollow(follow.id, error instanceof Error ? error : new Error("DSH 会话事件格式无效。"));
    }
  }

  private snapshot(follow: Follow, value: Record<string, any>): void {
    if (!Number.isSafeInteger(value.cursor) || !Array.isArray(value.records)) throw new Error("DSH 会话快照格式无效。");
    if (follow.sinceSeq !== undefined) {
      if (value.cursor < follow.sinceSeq) throw new Error("DSH 会话序号已变化，请重新连接。");
      const events = value.records.filter((record: any) => record.type === "event")
        .map((record: any) => record.event).filter((event: any) => event.seq > follow.sinceSeq!);
      const first = events[0]?.seq ?? value.cursor + 1;
      // 不在历史缺口后假装恢复成功，也不重新提交可能已经执行过的用户请求。
      if (events.length > MAX_REPLAY_EVENTS || (value.hasMore && first > follow.sinceSeq + 1)) {
        throw new Error("DSH 断线期间历史超过恢复上限，请检查 DSH 中的执行结果后继续。");
      }
      for (const event of events) {
        if (!this.follows.has(follow.id)) break;
        this.sessionEvent(follow, event);
      }
    }
    this.emit("message", JSON.stringify({ payload: { type: "session/baseline", sessionId: follow.sessionId, cursor: value.cursor } }));
    if (!this.follows.has(follow.id)) { follow.resolve(); return; }
    const attempt = value.assistantStream?.activeAttempt;
    if (attempt) {
      const previous = follow.state.attempt;
      const previousIndex = previous && previous.id === attempt.attemptId ? previous.nextIndex : 0;
      follow.state.attempt = { id: attempt.attemptId, turn: attempt.turn, step: attempt.step, nextIndex: previousIndex };
      if (follow.sinceSeq !== undefined) {
        let index = 0;
        for (const record of attempt.stream ?? []) {
          const chunks = record.type === "text-chunks" || record.type === "reasoning-chunks"
            ? (record.texts ?? []).map((text: string) => ({ type: record.type === "text-chunks" ? "text-delta" : "reasoning-delta", text, index: record.index }))
            : record.type === "tool-call-chunks" ? (record.args ?? []).map(() => ({ type: "tool-call-delta" }))
              : record.type === "chunk" ? [record.chunk] : [];
          for (const chunk of chunks) this.chunk(follow, attempt.attemptId, index++, chunk);
        }
        if (index !== attempt.nextIndex) throw new Error("DSH 回复快照不完整，请重新连接。");
      }
      follow.state.attempt.nextIndex = attempt.nextIndex;
    }
    follow.ready = true; clearTimeout(follow.timer); follow.resolve();
  }

  private assistantFrame(follow: Follow, frame: Record<string, any>): void {
    if (frame.type === "start") {
      if (follow.state.attempt?.id !== frame.attemptId) {
        follow.state.attempt = { id: frame.attemptId, turn: frame.turn, step: frame.step, nextIndex: 0 };
      }
    } else if (frame.type === "chunk") this.chunk(follow, frame.attemptId, frame.index, frame.chunk);
    else if (frame.type === "end" && follow.state.attempt?.id === frame.attemptId) follow.state.attempt = undefined;
  }

  private chunk(follow: Follow, attemptId: string, index: number, chunk: unknown): void {
    const attempt = follow.state.attempt;
    if (!attempt || attempt.id !== attemptId) throw new Error("DSH 回复流缺少起始事件。");
    if (index < attempt.nextIndex) return;
    if (index !== attempt.nextIndex) throw new Error("DSH 回复流不连续，请重新连接。");
    attempt.nextIndex++;
    this.sessionEvent(follow, { type: "assistant/chunk", data: {
      turn: attempt.turn, step: attempt.step, attemptId, index, chunk,
    } });
  }

  private sessionEvent(follow: Follow, event: unknown): void {
    this.emit("message", JSON.stringify({ payload: { type: "session/event", sessionId: follow.sessionId, event } }));
  }

  private failFollow(id: string, error: Error): void {
    const follow = this.follows.get(id);
    if (!follow) return;
    clearTimeout(follow.timer); this.follows.delete(id); follow.reject(error);
    if (this.socket.readyState === 1) this.send(JSON.stringify({ type: "cancel", streamId: id }));
    if (follow.ready) this.emit("session-error", follow.sessionId, error);
  }
}
