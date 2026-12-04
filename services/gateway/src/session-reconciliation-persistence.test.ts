import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { SegmentedEventHistoryStore } from "./segmented-event-history.js";
import { SessionHistoryStore } from "./session-history.js";
import { SessionTurnLock } from "./session-turn-lock.js";
import { reconcileCodexSession, reconciliationTarget } from "./codex-session-reconciliation.js";
import type { RemoteSession } from "./session.js";
import type { ServerMessage } from "./protocol.js";

test("万条磁盘历史与千条原生输出分页对账，缓存有界且只补缺失条目", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-self-healing-"));
  const disk = new SegmentedEventHistoryStore(root, { segmentMaxBytes: 64 * 1024, activeSegmentLimit: 2 });
  t.after(async () => { await disk.close(); await fs.rm(root, { recursive: true, force: true }); });
  const history = new SessionHistoryStore({ maxCachedEntries: 50,
    streamSessionHistory: (id) => disk.streamEntries(id), flushSessionHistory: (id) => disk.flush(id),
    loadRecentSessionHistoryEntries: (id, count) => disk.loadRecentEntries(id, count),
  }, (id, entry) => disk.append(id, entry));
  const completedAt = 1_791_950_000;
  let session: RemoteSession = { id: "s", provider: "codex", providerSessionId: "thread", activeTurnId: "turn",
    status: "running", title: "夹具", prompt: "", workspacePath: "/tmp", args: [], command: "fake",
    createdAt: "2026-10-14T00:00:00.000Z", lastUpdatedAt: "2026-10-14T00:00:00.000Z" };
  const event = (id: string, turnId: string): ServerMessage => ({ type: "session-output", sessionId: "s",
    timestamp: new Date(completedAt * 1000).toISOString(), payload: { sessionId: "s", stream: "event", eventType: "item/completed",
      jsonPayload: { threadId: "thread", turnId, item: { id, type: "agentMessage", text: "历史正文".repeat(20) } } } });
  for (let index = 0; index < 10_000; index++) {
    history.append("s", event(index < 9_300 ? `old-${index}` : `item-${index - 9_300}`, index < 9_300 ? "old-turn" : "turn"));
    if (index % 100 === 0) await history.flush("s");
  }
  await history.flush("s");
  const calls: string[] = [];
  const client = { onNotification: () => () => {},
    request: async <T>(method: string, params: Record<string, unknown>): Promise<T> => {
      calls.push(method);
      if (method === "thread/turns/list") return { data: [{ id: "turn", status: "completed", completedAt }] } as T;
      assert.equal(method, "thread/items/list");
      assert.equal(params.limit, 100);
      const start = Number(params.cursor ?? 0);
      return { data: Array.from({ length: 100 }, (_, n) => ({ turnId: "turn", completedAtMs: completedAt * 1000,
        item: { id: `item-${start + n}`, type: "agentMessage", text: "原生正文".repeat(20) } })),
        nextCursor: start + 100 < 1_000 ? String(start + 100) : null } as T;
    },
  };
  const lock = new SessionTurnLock();
  const target = reconciliationTarget(session)!;
  const host = { client, history, getSession: () => session,
    tryAcquire: (id: string) => lock.tryAcquire(id), recordReplayed: () => {}, restoreActive: () => {},
    applyEvent: (message: ServerMessage, skipOutput: boolean) => {
      if (!skipOutput) history.append("s", message);
      if (message.type === "session-output" && message.payload.eventType === "turn/completed") {
        session = { ...session, status: "completed", activeTurnId: undefined, lastCompletedTurnId: "turn" };
      }
    } };
  let ticks = 0;
  const timer = setInterval(() => { ticks++; }, 1);
  let result;
  try { result = await reconcileCodexSession(host, target, new AbortController().signal); }
  finally { clearInterval(timer); }
  assert.equal(result.scannedEntries, 10_000);
  assert.equal(result.recoveredItems, 300);
  assert.equal(result.nativeRequests, 13);
  assert.ok(ticks > 0);
  let persisted = 0;
  for await (const _entry of history.streamEntries("s")) persisted++;
  assert.equal(persisted, 10_301);
  const rerun = await reconcileCodexSession(host, target, new AbortController().signal);
  assert.equal(rerun.recoveredItems, 0);
  assert.equal(session.status, "completed");
  t.diagnostic(JSON.stringify({ ...result, nativeItems: 1000, persisted, cacheEntries: 50,
    eventLoopTicks: ticks, rssMiB: Math.round(process.memoryUsage().rss / 1024 / 1024) }));
});
