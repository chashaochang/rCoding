import assert from "node:assert/strict";
import test from "node:test";
import { ClaudeSubagentStopController } from "./claude-subagent-stop.js";
import { ClaudeTaskDetailRouter } from "./claude-task-detail-router.js";
import { handleSessionSubagentStopRoute } from "./session-subagent-stop-route.js";

const start = (taskId: string, runId = "01", kind = "local_agent") => ({ type: "system", subtype: "task_started", task_id: taskId, run_id: runId, task_type: kind });

test("停止目标仅含运行Agent，恢复后旧线程和其他router无权停止", () => {
  const router = new ClaudeTaskDetailRouter();
  router.consume(start("agent"), "turn");
  router.consume(start("shell", "01", "local_bash"), "turn");
  const old = router.stoppableAgents()[0]!;
  assert.equal(router.stoppableAgents().length, 1);
  router.consume(start("agent", "02"), "next");
  assert.notEqual(router.stoppableAgents()[0]?.threadId, old.threadId);
  assert.equal(new ClaudeTaskDetailRouter().stoppableAgents().length, 0);
  router.consume({ type: "system", subtype: "task_notification", task_id: "agent", run_id: "02", status: "stopped" }, "next");
  assert.equal(router.stoppableAgents().length, 0);
});

test("停止请求成功不伪造终态，重复请求去重，失败允许重试", async () => {
  const control = new ClaudeSubagentStopController();
  const target = { threadId: "thread", taskId: "real-task" };
  let calls = 0;
  assert.equal((await control.stop(target.threadId, () => target, async (taskId) => {
    assert.equal(taskId, "real-task"); calls++;
  })).status, "requested");
  assert.equal((await control.stop(target.threadId, () => target, async () => { calls++; })).status, "requested");
  assert.equal(calls, 1);
  assert.equal(control.capabilities([target])[0]?.stopStatus, "requested");
  assert.equal((await control.stop(target.threadId, () => undefined, async () => { calls++; })).status, "unavailable");
  control.capabilities([]);
  assert.equal((await control.stop(target.threadId, () => target, async () => { throw Error("no"); })).status, "failed");
  assert.equal((await control.stop(target.threadId, () => target, async () => {})).status, "requested");
});

test("超时不取消控制请求也不重复投递，未完成控制请求上限4", async () => {
  const control = new ClaudeSubagentStopController();
  const resolvers: Array<() => void> = [];
  const send = () => new Promise<void>((resolve) => resolvers.push(resolve));
  for (let i = 0; i < 4; i++) {
    const target = { threadId: `${i}`, taskId: `${i}` };
    assert.equal((await control.stop(`${i}`, () => target, send, 1)).status, "pending");
  }
  assert.equal((await control.stop("0", () => ({ threadId: "0", taskId: "0" }), send, 1)).status, "pending");
  assert.equal((await control.stop("5", () => ({ threadId: "5", taskId: "5" }), send, 1)).status, "busy");
  assert.equal(resolvers.length, 4);
  resolvers.forEach((resolve) => resolve());
});

test("停止HTTP鉴权、输入上限、会话隔离、批量快照及部分失败", async () => {
  const calls: string[] = [];
  let active = 0; let max = 0;
  const service = {
    getSessionById: (id: string) => id === "session",
    getSubagentStopCapabilities: () => [{ threadId: "new-agent" }],
    stopSubagent: async (id: string, threadId: string) => {
      assert.equal(id, "session"); calls.push(threadId); active++; max = Math.max(max, active);
      await new Promise((resolve) => setImmediate(resolve)); active--;
      if (threadId === "bad") throw Error("SDK failure");
      return { threadId, status: "requested" as const };
    },
  };
  const request = { method: "POST", pathname: "/sessions/session/subagents/stop", authorized: true,
    readBody: async () => ({ threadIds: ["a", "b", "c", "d", "e", "bad", "a"] }) };
  assert.equal((await handleSessionSubagentStopRoute({ ...request, authorized: false }, service))?.statusCode, 401);
  assert.equal((await handleSessionSubagentStopRoute({ ...request, pathname: "/sessions/other/subagents/stop" }, service))?.statusCode, 404);
  assert.equal((await handleSessionSubagentStopRoute({ ...request, readBody: async () => ({ threadIds: Array(21).fill("a") }) }, service))?.statusCode, 400);
  assert.equal(calls.length, 0);
  const result = await handleSessionSubagentStopRoute(request, service);
  assert.equal(result?.statusCode, 200);
  assert.equal((result?.body as any).results.at(-1).status, "failed");
  assert.deepEqual(calls, ["a", "b", "c", "d", "e", "bad"]);
  assert.equal(max, 4);
});
