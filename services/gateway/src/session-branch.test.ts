import assert from "node:assert/strict";
import test from "node:test";
import { SessionBranchCoordinator, SessionBranchError } from "./session-branch.js";
import type { RemoteSession } from "./session.js";

test("分支请求并发合并，重启后同键重试复用已保存会话", async () => {
  const sessions = new Map<string, RemoteSession>();
  let creates = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const input = { sessionId: "source", requestId: "branch-request-0001", lastTurnId: "turn-1" };
  const create = async (id: string) => {
    creates++;
    await gate;
    const result = { id, forkedFromSessionId: "source", branchRequestedTurnId: "turn-1" } as RemoteSession;
    sessions.set(id, result);
    return result;
  };
  const coordinator = new SessionBranchCoordinator();
  const first = coordinator.run(input, (id) => sessions.get(id), create);
  const second = coordinator.run(input, (id) => sessions.get(id), create);
  release();
  assert.equal(await first, await second);
  assert.equal(creates, 1);
  const restored = new SessionBranchCoordinator();
  assert.equal(await restored.run(input, (id) => sessions.get(id), create), await first);
  assert.equal(creates, 1);
  await assert.rejects(restored.run({ ...input, lastTurnId: "turn-2" }, (id) => sessions.get(id), create),
    (error: unknown) => error instanceof SessionBranchError && error.code === "branch_request_conflict");
});

test("分支失败释放并发容量，不缓存失败，也不执行替代会话", async () => {
  const coordinator = new SessionBranchCoordinator();
  const input = { sessionId: "source", requestId: "branch-request-0002" };
  await assert.rejects(coordinator.run(input, () => undefined, async () => { throw new Error("fork failed"); }), /fork failed/);
  const result = await coordinator.run(input, () => undefined, async (id) => ({ id } as RemoteSession));
  assert.ok(result.id);
  await assert.rejects(coordinator.run({ ...input, requestId: "bad" }, () => undefined, async () => result), /请求标识/);
});

test("同来源串行且全局最多两条分支，不为重复请求占额外容量", async () => {
  const coordinator = new SessionBranchCoordinator();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const input = { sessionId: "one", requestId: "branch-request-0001" };
  const create = async (id: string) => { await gate; return { id } as RemoteSession; };
  const first = coordinator.run(input, () => undefined, create);
  const repeat = coordinator.run(input, () => undefined, create);
  const second = coordinator.run({ ...input, sessionId: "two" }, () => undefined, create);
  const busy = (error: unknown) => error instanceof SessionBranchError && error.status === 429;
  await assert.rejects(coordinator.run({ ...input, sessionId: "three" }, () => undefined, create), busy);
  await assert.rejects(coordinator.run({ ...input, requestId: "branch-request-0002" }, () => undefined, create), busy);
  release();
  assert.equal(await first, await repeat);
  await second;
  assert.ok((await coordinator.run({ ...input, sessionId: "three" }, () => undefined, create)).id);
});
