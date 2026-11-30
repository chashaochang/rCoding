import assert from "node:assert/strict";
import test from "node:test";
import { ClaudeCodeRuntimeClient, type ClaudeRuntimeEvent } from "./claude-code-runtime-client.js";
import { loadGatewayConfig } from "./config.js";

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const system = (subtype: string, fields: Record<string, unknown> = {}) => ({ type: "system", subtype, session_id: "provider", ...fields });
function harness() {
  let wake: (() => void) | undefined;
  let ended = false;
  const queue: Record<string, unknown>[] = [];
  const events: ClaudeRuntimeEvent[] = [];
  const stoppedTasks: string[] = [];
  const push = (...messages: Record<string, unknown>[]) => { queue.push(...messages); wake?.(); };
  const close = () => { ended = true; wake?.(); };
  async function* messages() {
    yield system("init");
    while (!ended || queue.length) {
      if (queue.length) yield queue.shift()!;
      else await new Promise<void>((resolve) => { wake = resolve; });
    }
  }
  const client = new ClaudeCodeRuntimeClient(loadGatewayConfig({ GATEWAY_ENABLE_CLAUDE_CODE: "true" }), ((input: { prompt: AsyncIterable<unknown> }) => {
    void (async () => { for await (const _ of input.prompt) { /* 保持输入与SDK同寿命。 */ } close(); })();
    return Object.assign(messages(), { stopTask: async (taskId: string) => { stoppedTasks.push(taskId); }, interrupt: async () => { close(); }, close }) as never;
  }) as never);
  client.onEvent((event) => events.push(event));
  return { client, events, push, close, stoppedTasks, finished: () => events.filter((e) => e.type === "finished") };
}
test("运行时停止使用真实taskId且不结束父轮次，终态来自SDK，跨会话和已结束目标拒绝", async () => {
  const h = harness();
  try {
    await h.client.startTurn({ sessionId: "gateway", workspacePath: "/tmp", prompt: "任务" });
    h.push(system("task_started", { task_id: "real-task", task_type: "local_agent" }));
    await tick();
    const target = h.client.getSubagentStopCapabilities("gateway")[0]!;
    assert.ok(target);
    assert.equal((await h.client.stopSubagent("other", target.threadId)).status, "unavailable");
    assert.equal((await h.client.stopSubagent("gateway", target.threadId)).status, "requested");
    assert.deepEqual(h.stoppedTasks, ["real-task"]);
    assert.equal(h.finished().length, 0);
    assert.equal(h.client.getSubagentStopCapabilities("gateway").length, 1);
    h.push(system("task_notification", { task_id: "real-task", status: "stopped" }));
    await tick();
    assert.equal(h.client.getSubagentStopCapabilities("gateway").length, 0);
    assert.equal((await h.client.stopSubagent("gateway", target.threadId)).status, "unavailable");
    assert.equal(h.finished().length, 0);
    await h.client.interruptSession("gateway"); await tick();
    assert.equal(h.finished()[0]?.status, "cancelled");
  } finally { h.close(); await tick(); }
});

const result = { type: "result", session_id: "provider", result: "已提交后台" };
const idle = system("session_state_changed", { state: "idle" });
const running = system("session_state_changed", { state: "running" });

for (const kind of ["local_bash", "local_agent", "local_workflow"]) {
  test(`${kind}后台未完成时result和idle不结束父轮次，续跑正文不丢失`, async () => {
    const h = harness();
    try {
      const turn = await h.client.startTurn({ sessionId: "gateway", workspacePath: "/tmp", prompt: "构建" });
      h.push(running, system("task_started", { task_id: "task", task_type: kind }), result, idle);
      await tick();
      assert.equal(h.finished().length, 0);
      assert.equal(h.events.filter((e) => e.type === "agent-runtime" && e.event.type === "turn-completed").length, 0);
      h.push(system("task_notification", { task_id: "task", status: "completed" }), running,
        { type: "assistant", session_id: "provider", message: { id: "followup", content: [{ type: "text", text: "后台结果已验收" }] } }, idle);
      await tick();
      assert.equal(h.finished().length, 0, "旧result不能结束已唤醒的主线程");
      h.push(result, idle);
      await tick();
      assert.equal(h.finished().length, 1);
      assert.equal(h.finished()[0]?.status, "completed");
      const output = h.events.filter((e) => e.type === "output" && e.eventType === "item/completed");
      assert.match(JSON.stringify(output), /后台结果已验收/);
      assert.match(JSON.stringify(output), new RegExp(`claude-message-${turn.activeTurnId}-1`));
    } finally { h.client.closeWarmSessions(); h.close(); await tick(); }
  });
}

test("完整快照超过详情上限仍阻止结束，ambient监视器不阻止结束", async () => {
  const h = harness();
  try {
    await h.client.startTurn({ sessionId: "gateway", workspacePath: "/tmp", prompt: "任务" });
    h.push(running, system("background_tasks_changed", { tasks: Array.from({ length: 30 }, (_, i) => ({ task_id: `${i}`, task_type: "local_bash" })) }), result, idle);
    await tick();
    assert.equal(h.finished().length, 0);
    h.push(system("background_tasks_changed", { tasks: [{ task_id: "watch", ambient: true }] }), idle);
    await tick();
    assert.equal(h.finished().length, 1);
  } finally { h.client.closeWarmSessions(); h.close(); await tick(); }
});

for (const stop of [false, true]) {
  test(`后台等待时${stop ? "取消" : "进程退出"}不能报告成功`, async () => {
    const h = harness();
    await h.client.startTurn({ sessionId: "gateway", workspacePath: "/tmp", prompt: "任务" });
    h.push(running, system("task_started", { task_id: "task", task_type: "local_bash" }), result, idle);
    await tick();
    assert.equal(h.finished().length, 0);
    if (stop) await h.client.interruptSession("gateway");
    else h.close();
    await tick();
    assert.equal(h.finished().length, 1);
    assert.equal(h.finished()[0]?.status, stop ? "cancelled" : "failed");
  });
}

test("后台失败通知保留真实失败，主轮错误与Timeline一致", async () => {
  const h = harness();
  try {
    await h.client.startTurn({ sessionId: "gateway", workspacePath: "/tmp", prompt: "任务" });
    h.push(running, system("task_started", { task_id: "task", task_type: "local_bash" }), result, idle);
    await tick();
    h.push(system("task_notification", { task_id: "task", status: "failed", summary: "编译失败" }),
      running, { ...result, subtype: "error_during_execution", is_error: true, errors: ["编译失败"] }, idle);
    await tick();
    assert.equal(h.finished()[0]?.status, "failed");
    const failed = h.events.filter((e) => e.type === "agent-runtime" && e.event.type === "turn-failed");
    assert.equal(failed.length, 1);
    assert.match(JSON.stringify(failed), /编译失败/);
  } finally { h.close(); await tick(); }
});

test("最后idle之后任务清空无需第二次idle，迟到自动续跑重新恢复运行", async () => {
  const h = harness();
  try {
    const first = await h.client.startTurn({ sessionId: "gateway", workspacePath: "/tmp", prompt: "任务" });
    h.push(running, system("background_tasks_changed", { tasks: [{ task_id: "task" }] }), result, idle);
    await tick();
    assert.equal(h.finished().length, 0);
    h.push(system("background_tasks_changed", { tasks: [] }));
    await tick(); await tick();
    assert.equal(h.finished().length, 1);
    h.push(running, { type: "assistant", session_id: "provider", message: { id: "late", content: [{ type: "text", text: "迟到续跑结果" }] } }, result, idle);
    await tick();
    assert.equal(h.finished().length, 2);
    assert.match(JSON.stringify(h.events), /迟到续跑结果/);
    const statuses = h.events.filter((e) => e.type === "status" && e.status === "running");
    assert.ok(statuses.some((e) => e.type === "status" && e.activeTurnId !== first.activeTurnId));
  } finally { h.client.closeWarmSessions(); h.close(); await tick(); }
});

test("不发running的续跑卡住仍有超时兜底", async (t) => {
  const h = harness();
  try {
    await h.client.startTurn({ sessionId: "gateway", workspacePath: "/tmp", prompt: "任务" });
    t.mock.timers.enable({ apis: ["setTimeout"] });
    h.push(running, system("task_started", { task_id: "task", task_type: "local_bash" }), result, idle,
      system("task_notification", { task_id: "task", status: "completed" }),
      { type: "assistant", session_id: "provider", message: { id: "stuck", content: [{ type: "text", text: "正在验收" }] } });
    await tick();
    t.mock.timers.tick(10 * 60 * 1000);
    await tick();
    assert.equal(h.finished()[0]?.status, "failed");
  } finally { h.close(); await tick(); t.mock.timers.reset(); }
});

test("后台等待超时按失败收尾，不留下成功状态", async (t) => {
  const h = harness();
  try {
    await h.client.startTurn({ sessionId: "gateway", workspacePath: "/tmp", prompt: "任务" });
    t.mock.timers.enable({ apis: ["setTimeout"] });
    h.push(running, system("task_started", { task_id: "task", task_type: "local_bash" }), result, idle);
    await tick();
    t.mock.timers.tick(10 * 60 * 1000 - 1);
    assert.equal(h.finished().length, 0);
    t.mock.timers.tick(1);
    await tick();
    assert.equal(h.finished().length, 1);
    assert.equal(h.finished()[0]?.status, "failed");
  } finally { h.close(); await tick(); t.mock.timers.reset(); }
});

test("旧CLI后台回执不关闭输入，后台结束后新的result才完成", async () => {
  const h = harness();
  try {
    await h.client.startTurn({ sessionId: "gateway", workspacePath: "/tmp", prompt: "任务" });
    h.push({ type: "user", tool_use_result: { backgroundTaskId: "task", exitCode: 0 }, message: { content: [{ type: "tool_result", tool_use_id: "bash" }] } }, result);
    await tick();
    assert.equal(h.finished().length, 0);
    h.push(system("task_notification", { task_id: "task", status: "completed" }), result);
    await tick();
    assert.equal(h.finished().length, 1);
  } finally { h.close(); await tick(); }
});
