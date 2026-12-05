import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test, { type TestContext } from "node:test";
import { DevecoCodeRuntimeClient, type DevecoCodeRuntimeEvent } from "./deveco-code-runtime-client.js";
import type { PlatformSpawn } from "./platform-command.js";

const fixture = fileURLToPath(new URL("../test-fixtures/deveco-acp.mjs", import.meta.url));
const fakeSpawn = (mode: string): PlatformSpawn => (_command, args, options) =>
  spawn(process.execPath, [fixture, ...args, mode], options);

async function harness(t: TestContext) {
  // macOS 下 os.tmpdir() 为 /var 软链到 /private/var，规范化真实路径避免子进程 process.cwd() 断言失配。
  const cwd = await realpath(await mkdtemp(path.join(os.tmpdir(), "deveco-acp-")));
  const runtimeClients: DevecoCodeRuntimeClient[] = [];
  t.after(async () => {
    await Promise.all(runtimeClients.map((runtime) => runtime.shutdown()));
    await rm(cwd, { recursive: true, force: true });
  });
  function runtime(mode = "resume", options: Partial<ConstructorParameters<typeof DevecoCodeRuntimeClient>[0]> = {}) {
    const instance = new DevecoCodeRuntimeClient({ spawn: fakeSpawn(mode), ...options });
    runtimeClients.push(instance);
    return instance;
  }
  return {
    cwd, runtime, trace: async () => (await readFile(path.join(cwd, "acp-trace.jsonl"), "utf8")).trim().split("\n").map(JSON.parse),
  };
}

function observe(runtime: DevecoCodeRuntimeClient) {
  const events: DevecoCodeRuntimeEvent[] = [];
  runtime.onEvent((event) => events.push(event));
  return {
    events,
    next<K extends DevecoCodeRuntimeEvent["type"]>(type: K): Promise<Extract<DevecoCodeRuntimeEvent, { type: K }>> {
      return new Promise((resolve) => runtime.onEvent((event) => {
        if (event.type === type) resolve(event as Extract<DevecoCodeRuntimeEvent, { type: K }>);
      }));
    },
  };
}

const input = (cwd: string, prompt: string, providerSessionId?: string, extra: Record<string, unknown> = {}) => ({
  cwd, prompt, providerSessionId, sessionId: "session", providerConfigId: "provider", onReady: () => {}, ...extra,
});

test("CLI 握手通过不代表已登录，明确区分未安装、版本错误和认证", { timeout: 5000 }, async (t) => {
  const h = await harness(t);
  const auth = h.runtime("auth");
  assert.match((await auth.testConfig()).message!, /首次会话/);
  await assert.rejects(auth.startTurn(input(h.cwd, "hello")), { code: "auth" });
  assert.equal((await h.runtime("wrong-version").testConfig()).ok, false);
  const missing = new DevecoCodeRuntimeClient({ command: path.join(h.cwd, "missing-deveco") });
  assert.match((await missing.testConfig()).message!, /找不到/);
});

test("跨进程续聊只传原生 ID 和新指令；支持 load 时过滤旧回放", { timeout: 5000 }, async (t) => {
  for (const mode of ["resume", "load"]) {
    await t.test(mode, async (t) => {
      const h = await harness(t);
      const original = h.runtime(mode);
      const finished = observe(original).next("finished");
      await original.startTurn(input(h.cwd, "first"));
      const first = await finished;
      assert.equal(first.status, "completed");
      await original.shutdown();
      const next = h.runtime(mode);
      const o = observe(next);
      const done = o.next("finished");
      await next.startTurn(input(h.cwd, "second", first.providerSessionId));
      assert.equal((await done).providerSessionId, first.providerSessionId);
      assert.equal(o.events.flatMap((e) => e.type === "output" ? [e.output.chunk] : []).join(""), "reply second");
      const trace = await h.trace();
      assert.deepEqual(trace.map((e) => e.method), ["session/new", "session/prompt", `session/${mode}`, "session/prompt"]);
      assert.notEqual(trace[0].pid, trace[2].pid);
      assert.deepEqual(trace[2].params, { cwd: h.cwd, mcpServers: [], sessionId: first.providerSessionId });
      assert.equal(trace[3].params.prompt[0].text, "second");
    });
  }
});

test("恢复不支持或请求失败时不尝试 load、新建或重发", { timeout: 5000 }, async (t) => {
  const h = await harness(t);
  const original = h.runtime();
  const done = observe(original).next("finished");
  await original.startTurn(input(h.cwd, "first"));
  const { providerSessionId } = await done;
  await original.shutdown();
  for (const mode of ["none", "resume-fail"]) {
    await assert.rejects(h.runtime(mode).startTurn(input(h.cwd, "second", providerSessionId)), { code: "resume" });
  }
  assert.deepEqual((await h.trace()).map((e) => e.method), ["session/new", "session/prompt", "session/resume"]);
});

test("仅允许单次审批；拒绝工具后仍接收后续文本和终态", { timeout: 5000 }, async (t) => {
  const h = await harness(t);
  const runtime = h.runtime();
  const o = observe(runtime);
  let nativeId: string | undefined;
  for (const [prompt, decision, expected] of [
    ["approval-allow", "approved", "local-allow"],
    ["approval-deny", "rejected", "local-deny"],
    ["approval-unsafe", "rejected", "local-deny"],
  ] as const) {
    const permission = o.next("approval");
    const finished = o.next("finished");
    await runtime.startTurn(input(h.cwd, prompt, nativeId));
    const p = await permission;
    assert.equal(p.canApprove, prompt !== "approval-unsafe");
    assert.equal(runtime.resolvePermission(p.sessionId, "stale", p.requestId, "approved"), false);
    if (!p.canApprove) assert.equal(runtime.resolvePermission(p.sessionId, p.turnId, p.requestId, "approved"), false);
    assert.equal(runtime.resolvePermission(p.sessionId, p.turnId, p.requestId, decision), true);
    assert.equal(runtime.resolvePermission(p.sessionId, p.turnId, p.requestId, decision), false);
    const turn = await finished;
    assert.equal(turn.status, "completed");
    nativeId = turn.providerSessionId;
    const events = o.events.filter((e) => e.turnId === turn.turnId && e.type === "output");
    assert.ok(events.some((e) => e.type === "output" && e.output.eventType === "item/started"));
    assert.ok(events.some((e) => e.type === "output" && e.output.chunk === (decision === "approved" ? "allowed" : "continued after denial")));
    assert.equal((await h.trace()).filter((e) => e.method === "permission-result").at(-1).params.outcome.optionId, expected);
  }
});

test("无标题的权限请求直接取消，不弹审批也不中断轮次", { timeout: 5000 }, async (t) => {
  const h = await harness(t);
  const runtime = h.runtime();
  const o = observe(runtime);
  const done = o.next("finished");
  await runtime.startTurn(input(h.cwd, "approval-no-title"));
  const turn = await done;
  assert.equal(turn.status, "completed");
  assert.ok(!o.events.some((e) => e.type === "approval"));
  assert.ok(o.events.some((e) => e.type === "output" && e.output.chunk === "continued after denial"));
});

test("网关侧权限模式 auto 自动单次授权、full 自动全部允许，均不弹人工审批", { timeout: 5000 }, async (t) => {
  for (const [mode, expectedOption] of [["auto", "local-allow"], ["full", "global-allow"]] as const) {
    await t.test(mode, async (t) => {
      const h = await harness(t);
      const runtime = h.runtime();
      const o = observe(runtime);
      const done = o.next("finished");
      await runtime.startTurn(input(h.cwd, "approval-allow", undefined, { permissionMode: mode }));
      const turn = await done;
      assert.equal(turn.status, "completed");
      assert.ok(!o.events.some((e) => e.type === "approval"), "自动代答不应弹出人工审批");
      assert.equal(
        (await h.trace()).filter((e) => e.method === "permission-result").at(-1).params.outcome.optionId,
        expectedOption,
      );
    });
  }
});

test("停止先废弃旧审批，CLI 未响应 cancel 时收回子进程", { timeout: 5000 }, async (t) => {
  const h = await harness(t);
  let exit: Promise<unknown> | undefined;
  const runtime = h.runtime("ignore-cancel", { interruptMs: 100, spawn: (...args) => {
    const child = fakeSpawn("ignore-cancel")(...args);
    exit = once(child, "exit");
    return child;
  } });
  const o = observe(runtime);
  const permission = o.next("approval");
  const expired = o.next("approval-expired");
  const finished = o.next("finished");
  await runtime.startTurn(input(h.cwd, "approval-hold"));
  const p = await permission;
  await runtime.interruptSession(p.sessionId);
  assert.equal((await finished).status, "cancelled");
  assert.equal((await expired).requestId, p.requestId);
  assert.equal(runtime.resolvePermission(p.sessionId, p.turnId, p.requestId, "approved"), false);
  await exit;
  assert.equal((await h.trace()).filter((e) => e.method === "session/cancel").length, 1);
});

test("断线只报告未确认；进程空闲回收和容量限制不丢绑定", { timeout: 5000 }, async (t) => {
  const h = await harness(t);
  let exit: Promise<unknown> | undefined;
  const runtime = h.runtime("resume", { maxProcesses: 1, idleMs: 50, spawn: (...args) => {
    const child = fakeSpawn("resume")(...args);
    exit = once(child, "exit");
    return child;
  } });
  const o = observe(runtime);
  let finished = o.next("finished");
  await runtime.startTurn(input(h.cwd, "hang"));
  await assert.rejects(runtime.startTurn(input(h.cwd, "another")), { code: "busy" });
  assert.equal((await runtime.testConfig()).ok, false);
  await runtime.interruptSession("session");
  const interrupted = await finished;
  assert.equal(interrupted.status, "cancelled");
  await exit;
  finished = o.next("finished");
  await runtime.startTurn(input(h.cwd, "disconnect", interrupted.providerSessionId));
  const failed = await finished;
  assert.equal(failed.status, "failed");
  assert.match(failed.error!, /无法确认/);
  assert.equal(failed.providerSessionId, interrupted.providerSessionId);
});

test("ACP 限制单条消息大小和单轮更新数量", { timeout: 5000 }, async (t) => {
  const h = await harness(t);
  for (const prompt of ["oversize", "too-many-updates"]) {
    const runtime = h.runtime();
    const o = observe(runtime);
    const done = o.next("finished");
    await runtime.startTurn(input(h.cwd, prompt));
    assert.equal((await done).status, "failed");
    assert.ok(o.events.length <= 8194);
  }
});

test("模型发现只创建配置会话并关闭；中止探测释放进程容量", { timeout: 5000 }, async (t) => {
  const h = await harness(t);
  const runtime = h.runtime("models", { cwd: h.cwd });
  const models = await runtime.discoverModels(new AbortController().signal);
  assert.deepEqual(models.map((model) => model.id), ["model-a", "model-b"]);
  assert.deepEqual((await h.trace()).map((e) => e.method), ["session/new", "session/close"]);
  const slow = h.runtime("models-hang-new", { cwd: h.cwd, maxProcesses: 1 });
  await assert.rejects(slow.discoverModels(AbortSignal.timeout(100)));
  assert.equal((await slow.testConfig()).ok, true);
});

test("指定模型在 prompt 前生效，同进程续聊复用，跨进程恢复重新设置", { timeout: 5000 }, async (t) => {
  const h = await harness(t);
  let runtime = h.runtime("models");
  let observer = observe(runtime);
  let done = observer.next("finished");
  let readyModel: string | undefined;
  await runtime.startTurn({ ...input(h.cwd, "first"), model: "model-b", onReady: () => { readyModel = "model-b"; } });
  const first = await done;
  assert.equal(readyModel, "model-b");
  done = observer.next("finished");
  await runtime.startTurn({ ...input(h.cwd, "second", first.providerSessionId), model: "model-b" });
  await done;
  await runtime.shutdown();
  runtime = h.runtime("models"); observer = observe(runtime); done = observer.next("finished");
  await runtime.startTurn({ ...input(h.cwd, "third", first.providerSessionId), model: "model-b" });
  await done;
  const trace = await h.trace();
  assert.deepEqual(trace.map((e) => e.method), ["session/new", "session/set_config_option", "session/prompt",
    "session/prompt", "session/resume", "session/set_config_option", "session/prompt"]);
  assert.equal(trace[1].params.value, "model-b");
});

test("无效或被拒绝的模型不发送 prompt", { timeout: 5000 }, async (t) => {
  for (const mode of ["models-reject", "models"]) {
    const h = await harness(t);
    const runtime = h.runtime(mode);
    await assert.rejects(runtime.startTurn({ ...input(h.cwd, "must-not-send"), model: mode === "models" ? "unknown" : "model-b" }));
    assert.ok(!(await h.trace()).some((e) => e.method === "session/prompt"));
  }
});

test("CLI 配置通知刷新实际模型且跟随对应会话", { timeout: 5000 }, async (t) => {
  const h = await harness(t); const runtime = h.runtime("models"); const o = observe(runtime);
  const changed = o.next("model"); const done = o.next("finished");
  await runtime.startTurn(input(h.cwd, "model-update"));
  assert.equal((await changed).model, "model-b"); await done;
});

test("模型、思考档位与图片附件在同一 ACP 轮次生效", { timeout: 5000 }, async (t) => {
  const h = await harness(t);
  const imagePath = path.join(h.cwd, "upload.png");
  await writeFile(imagePath, Buffer.from("png-data"));
  const runtime = h.runtime("permissions");
  const o = observe(runtime);
  const done = o.next("finished");
  await runtime.startTurn(input(h.cwd, "first", undefined, {
    model: "model-b", reasoningEffort: "low",
    attachments: [{ id: "image", originalName: "upload.png", mimeType: "image/png", size: 8,
      kind: "image", relativePath: "upload.png", absolutePath: imagePath }],
  }));
  await done;
  const prompt = (await h.trace()).find((entry) => entry.method === "session/prompt");
  assert.equal(prompt?.params.prompt[1]?.type, "image");
  assert.ok((await h.trace()).some((entry) => entry.method === "session/set_config_option"
    && entry.params.configId === "model" && entry.params.value === "model-b"));
  assert.ok((await h.trace()).some((entry) => entry.method === "session/set_config_option"
    && entry.params.configId === "thought_level" && entry.params.value === "low"));
});

test("明确 stopReason 错误透出为失败", { timeout: 5000 }, async (t) => {
  const h = await harness(t);
  const runtime = h.runtime();
  const o = observe(runtime);
  const done = o.next("finished");
  await runtime.startTurn(input(h.cwd, "stop-max-tokens"));
  const finished = await done;
  assert.equal(finished.status, "failed");
  assert.match(finished.error!, /最大输出长度/);
});

test("超长命令授权标题按 UTF-8 有界截断，不再静默取消轮次", { timeout: 5000 }, async (t) => {
  const h = await harness(t);
  const runtime = h.runtime();
  const o = observe(runtime);
  const permission = o.next("approval");
  const finished = o.next("finished");
  await runtime.startTurn(input(h.cwd, "approval-long-title"));
  const p = await permission;
  assert.equal(p.toolKind, "execute");
  assert.equal(p.canApprove, true);
  assert.ok(Buffer.byteLength(p.summary, "utf8") <= 1024);
  assert.ok(p.summary.endsWith("..."));
  assert.ok(p.command && p.command.includes("very-long-module-file-44.ts"));
  assert.ok(Buffer.byteLength(p.command!, "utf8") <= 4000);
  assert.equal(runtime.resolvePermission(p.sessionId, p.turnId, p.requestId, "approved"), true);
  const turn = await finished;
  assert.equal(turn.status, "completed");
  assert.equal((await h.trace()).filter((e) => e.method === "permission-result").at(-1).params.outcome.optionId, "local-allow");
});

test("插话取消旧轮次且不外发其终态，同一原生会话立即可发起新轮次", { timeout: 5000 }, async (t) => {
  const h = await harness(t);
  const runtime = h.runtime();
  const o = observe(runtime);
  let nativeId = "";
  await runtime.startTurn({ ...input(h.cwd, "hang"), onReady: (turn) => { nativeId = turn.providerSessionId; } });
  let cancelled = false;
  const done = o.next("finished");
  await runtime.steerTurn({ sessionId: "session", providerConfigId: "provider", providerSessionId: nativeId,
    cwd: h.cwd, prompt: "steered", onCancelled: () => { cancelled = true; }, onReady: () => {} });
  assert.equal(cancelled, true);
  const turn = await done;
  assert.equal(turn.status, "completed");
  assert.equal(turn.providerSessionId, nativeId);
  assert.equal(o.events.filter((e) => e.type === "finished").length, 1);
  assert.equal(o.events.flatMap((e) => e.type === "output" ? [e.output.chunk] : []).join(""), "reply steered");
  assert.ok((await h.trace()).some((e) => e.method === "session/cancel"));
});

test("normalizeDevecoCodeTurnTokenUsage 正确归一化单轮增量与缓存命中输入并兼容 UsageLedger", async () => {
  const { normalizeDevecoCodeTurnTokenUsage } = await import("./deveco-code-runtime-client.js");
  const { UsageLedgerStore } = await import("./usage-ledger.js");

  const turn1 = normalizeDevecoCodeTurnTokenUsage({
    inputTokens: 10285,
    outputTokens: 20,
    cachedReadTokens: 0,
    cachedWriteTokens: 0,
    thoughtTokens: 18,
    totalTokens: 10305,
  }, 1048576, 10285);

  const turn2 = normalizeDevecoCodeTurnTokenUsage({
    inputTokens: 2153,
    outputTokens: 21,
    cachedReadTokens: 8228,
    cachedWriteTokens: 0,
    thoughtTokens: 19,
    totalTokens: 10402,
  }, 1048576, 10381);

  assert.ok(turn1 && turn2);
  assert.equal(turn1.mode, "delta");
  assert.equal((turn2.turnUsage as { inputTokens: number }).inputTokens, 2153 + 8228);
  assert.equal((turn2.turnUsage as { cachedInputTokens: number }).cachedInputTokens, 8228);
  assert.equal((turn2.turnUsage as { reasoningOutputTokens: number }).reasoningOutputTokens, 19);
  assert.equal((turn2.last as { totalTokens: number }).totalTokens, 10381);
  assert.equal((turn2.last as { outputTokens: number }).outputTokens, 0);

  assert.equal((turn1 as { modelContextWindow: number }).modelContextWindow, 1048576);

  const ledger = new UsageLedgerStore();
  ledger.recordTimelineEntry({
    sequence: 1,
    message: {
      type: "session-output",
      sessionId: "s-deveco",
      timestamp: "2026-11-26T08:50:00.000Z",
      payload: {
        sessionId: "s-deveco",
        stream: "stdout",
        chunk: "",
        eventType: "thread/tokenUsage/updated",
        jsonPayload: { sourceProvider: "deveco-code", turnId: "t1", tokenUsage: turn1 },
      },
    },
  });
  ledger.recordTimelineEntry({
    sequence: 2,
    message: {
      type: "session-output",
      sessionId: "s-deveco",
      timestamp: "2026-11-26T08:51:00.000Z",
      payload: {
        sessionId: "s-deveco",
        stream: "stdout",
        chunk: "",
        eventType: "thread/tokenUsage/updated",
        jsonPayload: { sourceProvider: "deveco-code", turnId: "t2", tokenUsage: turn2 },
      },
    },
  });

  const snap = ledger.toSnapshot(true);
  const session = snap.sessions["s-deveco"];
  assert.ok(session);
  // 首轮有效 10305 + 次轮有效 (2153 + 21 = 2174) = 12479；总消耗 10305 + 10402 = 20707
  assert.equal(session.totalTokens, 12479);
  assert.equal(session.rawTotalTokens, 20707);
});

test("无后缀 availableModels 配合 thought_level 仍保留思考档位，不误判为不支持", { timeout: 5000 }, async (t) => {
  const h = await harness(t);
  const runtime = h.runtime("models-plain", { cwd: h.cwd });
  const models = await runtime.discoverModels(new AbortController().signal);
  assert.deepEqual(models.map((m) => m.id), ["model-a", "model-b"]);
  for (const model of models) {
    assert.deepEqual(model.supportedReasoningEfforts, ["low", "high", "max"]);
    assert.equal(model.reasoning?.status, "supported");
    assert.equal(model.reasoning?.source, "deveco-code-acp");
  }
  // discoverModels 成功后应回写缓存，随后 modelOptions() 直接命中且无需重新拉起进程。
  const cached = await runtime.modelOptions();
  assert.deepEqual(cached.map((m) => m.id), ["model-a", "model-b"]);
});

test("discoverModels 遵守进程上限并在满载时显式拒绝", { timeout: 5000 }, async (t) => {
  const h = await harness(t);
  const runtime = h.runtime("resume", { cwd: h.cwd, maxProcesses: 1 });
  const o = observe(runtime);
  await runtime.startTurn(input(h.cwd, "hang"));
  await assert.rejects(
    runtime.discoverModels(new AbortController().signal),
    (error: unknown) => error instanceof Error && "code" in error && (error as { code?: string }).code === "busy",
  );
  const done = o.next("finished");
  await runtime.interruptSession("session");
  await done;
});

test("运行中调用 updatePermissionMode 实时生效：从 ask 切到 auto 可自动放行后续审批", { timeout: 5000 }, async (t) => {
  const h = await harness(t);
  const runtime = h.runtime();
  const o = observe(runtime);
  const firstApproval = o.next("approval");
  const done = o.next("finished");
  await runtime.startTurn(input(h.cwd, "approval-two-step", undefined, { permissionMode: "ask" }));
  const approval = await firstApproval;
  // 在批准第一个请求前将当前运行槽位切换到 auto，第二个审批请求应由网关自动单次放行而不再弹窗。
  runtime.updatePermissionMode("session", "auto");
  assert.equal(runtime.resolvePermission("session", approval.turnId, approval.requestId, "approved"), true);
  const turn = await done;
  assert.equal(turn.status, "completed");
  assert.equal(o.events.filter((e) => e.type === "approval").length, 1);
  const results = (await h.trace()).filter((e) => e.method === "permission-result");
  assert.deepEqual(results.map((r) => r.params.outcome.optionId), ["local-allow", "local-allow"]);
});

test("DevEco Code 轮次结束的 3M 整轮累计不会覆盖 usage_update 记录的当前上下文占用", { timeout: 5000 }, async (t) => {
  const h = await harness(t);
  const runtime = h.runtime();
  const o = observe(runtime);
  const done = o.next("finished");
  await runtime.startTurn(input(h.cwd, "context-vs-turn-usage"));
  assert.equal((await done).status, "completed");

  const tokenEvent = o.events.find(
    (event): event is Extract<DevecoCodeRuntimeEvent, { type: "output" }> =>
      event.type === "output" && event.output.eventType === "thread/tokenUsage/updated",
  );
  assert.ok(tokenEvent);
  const tokenUsage = tokenEvent.output.jsonPayload.tokenUsage as Record<string, any>;
  assert.equal(tokenUsage.modelContextWindow, 1_000_000);
  assert.equal(tokenUsage.last.totalTokens, 180_000);
  assert.equal(tokenUsage.turnUsage.totalTokens, 3_000_000);
  assert.equal(tokenUsage.total.totalTokens, 3_000_000);
});

