import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { PiAgentSessionStorage } from './pi-agent-session-storage.js';
import type { SessionAttachment } from './session.js';
import { AgentContentStore } from "./agent-content-store.js";
import { createPiWriteDiffTool } from "./pi-agent-write-diff.js";
import { PiAgentSdkInstaller } from "./pi-agent-sdk-installer.js";
import { PiAgentRuntimeClient, type PiAgentRuntimeEvent } from "./pi-agent-runtime-client.js";
import type { PiAgentProviderConfig } from "./provider-config.js";
import type { GatewayConfig } from "./config.js";

// CI 可提供隔离安装入口；普通测试绝不联网安装 SDK 或访问真实 Provider。
const entry = process.env.PI_AGENT_CONTRACT_ENTRY;
test("真实最新 Pi SDK：回环工具审批、拒绝、取消及跨实例上下文恢复", { skip: !entry, timeout: 30_000 }, async (t) => {
  const manifest = JSON.parse(await readFile(path.resolve(path.dirname(entry!), "../package.json"), "utf8"));
  assert.match(manifest.version, /^\d+\.\d+\.\d+/);
  t.diagnostic(`SDK 实测版本：${manifest.version}`);
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-contract-"));
  const runtimeDir = path.join(root, "runtime");
  await mkdir(path.join(runtimeDir, "versions"), { recursive: true });
  // 真实安装器从 latest 的隔离产物加载，测试本身不会再次 npm 安装。
  const installRoot = path.resolve(path.dirname(entry!), "../../../../");
  await symlink(installRoot, path.join(runtimeDir, "versions", manifest.version));
  await writeFile(path.join(runtimeDir, "current.json"), JSON.stringify({ version: manifest.version, checkedAt: Date.now() }));
  const installer = new PiAgentSdkInstaller(runtimeDir);
  assert.equal(await installer.isInstalled(), true);
  const workspace = path.join(root, "workspace");
  const agentDir = path.join(root, "agent");
  await mkdir(workspace); await mkdir(agentDir);
  const contentStore = new AgentContentStore(path.join(root, "content"));
  let writeContent = "rewritten\n";
  const requests: any[] = [];
  let mode: "tool" | "edit" | "write" | "text" | "wait" | "queue" | "compact" = "tool";
  let releaseQueue: (() => void) | undefined;
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    if (req.method !== "POST") { res.writeHead(404); res.end(); return; }
    const request = JSON.parse(body); requests.push(request);
    assert.equal(req.headers.authorization, "Bearer synthetic-key");
    res.writeHead(200, { "content-type": "text/event-stream" });
    const send = (type: string, data: Record<string, unknown>) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    const response = { id: "resp-test", object: "response", status: "in_progress", output: [] };
    send("response.created", { response });
    const last = request.input.at(-1);
    if ((mode === "tool" || mode === "edit" || mode === "write") && last.type !== "function_call_output") {
      const item = { type: "function_call", id: `fc-${requests.length}`, call_id: `call-${requests.length}`,
        name: mode === "write" ? "write" : mode === "edit" ? "edit" : "bash", arguments: JSON.stringify(mode === "write"
          ? { path: "synthetic.txt", content: writeContent } : mode === "edit"
          ? { path: "synthetic.txt", edits: [{ oldText: "before", newText: "after" }] }
          : { command: "printf SYNTHETIC_PONG" }) };
      send("response.output_item.added", { output_index: 0, item: { ...item, arguments: "" } });
      send("response.function_call_arguments.delta", { output_index: 0, item_id: item.id, delta: item.arguments });
      send("response.function_call_arguments.done", { output_index: 0, item_id: item.id, arguments: item.arguments });
      send("response.output_item.done", { output_index: 0, item });
      send("response.completed", { response: { ...response, status: "completed", output: [item], usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } } });
    } else {
      const value = mode === "wait" ? "等待" : mode === "compact" ? "真实 SDK 压缩上下文\n".repeat(700) : "合成回复";
      const item = { type: "message", id: "msg-test", role: "assistant", status: "completed", content: [{ type: "output_text", text: value, annotations: [] }] };
      send("response.output_item.added", { output_index: 0, item: { ...item, content: [] } });
      send("response.content_part.added", { output_index: 0, content_index: 0, item_id: item.id, part: { type: "output_text", text: "", annotations: [] } });
      send("response.output_text.delta", { output_index: 0, content_index: 0, item_id: item.id, delta: value });
      if (mode === "wait") return;
      if (mode === "queue" && !JSON.stringify(request.input).includes("STEER_SYNTHETIC")) {
        await new Promise<void>(resolve => { releaseQueue = resolve; });
      }
      send("response.output_text.done", { output_index: 0, content_index: 0, item_id: item.id, text: value });
      send("response.output_item.done", { output_index: 0, item });
      send("response.completed", { response: { ...response, status: "completed", output: [item], usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } } });
    }
    res.end();
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  const provider: PiAgentProviderConfig = { id: "contract", type: "pi-agent", displayName: "contract", enabled: true,
    baseUrl: `http://127.0.0.1:${address.port}/v1`, apiKey: "synthetic-key", models: ["gpt-4o-mini"],
    modelsSource: "manual", updatedAt: "", order: 0, modelProvider: "openai", defaultModel: "gpt-4o-mini",
    modelApi: "openai-responses", thinkingLevel: "off", trustMode: "ask", approvedTools: ["bash", "edit", "write"] };
  const clients: PiAgentRuntimeClient[] = [];
  const makeClient = () => {
    const client = new PiAgentRuntimeClient({ dataDir: root } as GatewayConfig, () => provider, {
      agentDir, sdkInstaller: installer, contentStore,
    }); clients.push(client); return client;
  };
  const run = async (client: PiAgentRuntimeClient, id: string, prompt: string, previous?: string, approve = true, context: { model?: string; reasoningEffort?: string; providerConfig?: PiAgentProviderConfig; attachments?: SessionAttachment[]; workspaceFileRefs?: any[] } = {}) => {
    const events: PiAgentRuntimeEvent[] = [];
    let resolve!: (event: Extract<PiAgentRuntimeEvent, { type: "finished" }>) => void;
    const done = new Promise<Extract<PiAgentRuntimeEvent, { type: "finished" }>>(r => { resolve = r; });
    const off = client.onEvent(e => {
      if (e.sessionId !== id) return;
      events.push(e);
      if (e.type === "approval-requested") client.resolvePermission(e.backendRequestId, approve ? "approved" : "rejected");
      if (mode === "wait" && e.type === "output" && e.eventType === "item/agentMessage/delta") void client.interruptSession(id);
      if (e.type === "finished") resolve(e);
    });
    try {
      const started = await client.startTurn({ sessionId: id, workspacePath: workspace, prompt, providerSessionId: previous, ...context });
      const finished = await done;
      return { started, finished, events };
    } finally { off(); }
  };
  try {
    await t.test("真实 SDK 的发现与执行能力一致，max 默认进入请求、显式覆盖和无映射拒绝", async () => {
      const loaded = await installer.load();
      const installed = await installer.loadInstalled();
      assert.equal(typeof loaded.getSupportedThinkingLevels, "function");
      assert.equal(installed?.getSupportedThinkingLevels, loaded.getSupportedThinkingLevels);
      const mapped: PiAgentProviderConfig = { ...provider, models: ["synthetic-reasoning"],
        defaultModel: "synthetic-reasoning", thinkingLevel: "max",
        modelDefinitions: [{ id: "synthetic-reasoning", reasoning: true, thinkingLevelMap: { max: "max" } }] };
      const client = makeClient();
      await client.validateSessionConfig(mapped, mapped.defaultModel, "max");
      mode = "text";
      for (const effort of [undefined, "high"]) {
        const before = requests.length;
        const result = await run(client, `reasoning-${effort ?? "default"}`, "合成推理测试", undefined, true,
          { providerConfig: mapped, reasoningEffort: effort });
        assert.equal(result.finished.exitStatus, "completed", result.finished.errorMessage);
        assert.equal(requests.length - before, 1);
        assert.equal(requests.at(-1).model, mapped.defaultModel);
        assert.equal(requests.at(-1).reasoning.effort, effort ?? "max");
      }
      const before = requests.length;
      const unmapped = { ...mapped, modelDefinitions: [{ id: mapped.defaultModel, reasoning: true }] };
      await assert.rejects(client.validateSessionConfig(unmapped, unmapped.defaultModel, "max"), /推理档位/);
      const rejected = await run(client, "reasoning-unmapped", "不可静默降档", undefined, true, { providerConfig: unmapped });
      assert.equal(rejected.finished.exitStatus, "error");
      assert.match(rejected.finished.errorMessage ?? "", /推理档位/);
      assert.equal(requests.length, before);
      mode = "tool";
    });
    await t.test("停用草稿通过真实 SDK 发出最小连接探针，不创建 Agent 会话", async () => {
      mode = "text";
      const client = makeClient();
      const events: PiAgentRuntimeEvent[] = [];
      const off = client.onEvent(event => events.push(event));
      const result = await client.testConfig({ ...provider, enabled: false });
      off();
      assert.equal(result.ok, true, result.message);
      assert.equal(requests.at(-1).model, "gpt-4o-mini");
      assert.equal(requests.at(-1).max_output_tokens, 32);
      assert.match(JSON.stringify(requests.at(-1).input), /Reply with OK/);
      assert.equal(requests.at(-1).tools?.length, 1);
      assert.ok(requests.at(-1).tools.every((tool: any) => tool.strict !== true));
      assert.equal(events.length, 0);
      mode = "tool";
    });
    // 同文件两个 write 的快照必须在 SDK 原生互斥队列内，第二个基于第一个落盘结果。
    const nativeWrite = createPiWriteDiffTool(await installer.load(), workspace)!;
    const [created, changed] = await Promise.all([
      nativeWrite.execute("native-one", { path: "native.txt", content: "one\n" }),
      nativeWrite.execute("native-two", { path: "native.txt", content: "two\n" }),
    ]);
    assert.equal(created.details.fileChangeKind, "created");
    assert.match(changed.details.patch, /-one\n\+two/);
    const first = await run(makeClient(), "conversation", "记住合成编号 ALPHA 并执行工具");
    assert.equal(first.finished.exitStatus, "completed", first.finished.errorMessage);
    assert.ok(first.events.some(e => e.type === "approval-requested"));
    assert.ok(JSON.stringify(first.events).includes("SYNTHETIC_PONG"));
    const toolDone = first.events.find(e => e.type === "output" && e.eventType === "pi-agent/toolSnapshot"
      && e.jsonPayload?.status === "completed");
    assert.equal(toolDone?.type === "output" ? toolDone.jsonPayload?.exitCode : undefined, 0);
    assert.equal(first.events.filter(e => e.type === "output" && e.eventType === "item/agentMessage/delta").map(e => e.type === "output" ? e.chunk : "").join(""), "合成回复");
    mode = "text";
    const second = await run(makeClient(), "conversation", "继续", first.started.providerSessionId);
    assert.equal(second.finished.exitStatus, "completed", second.finished.errorMessage);
    assert.ok(JSON.stringify(requests.at(-1).input).includes("ALPHA"));
    assert.equal(await clients.at(-1)!.canResume("conversation", first.started.providerSessionId, provider.id, workspace), true);
    assert.equal(await clients.at(-1)!.canResume("conversation", first.started.providerSessionId, "other", workspace), false);
    const configuredClient = makeClient();
    await configuredClient.validateSessionConfig(provider, 'gpt-4o', 'off');
    const reconfigured = await run(configuredClient, 'conversation', '配置后继续', first.started.providerSessionId, true, { model: 'gpt-4o', reasoningEffort: 'off' });
    assert.equal(reconfigured.finished.exitStatus, 'completed');
    assert.equal(requests.at(-1).model, 'gpt-4o');
    assert.ok(JSON.stringify(requests.at(-1).input).includes('ALPHA'));
    const storage = new PiAgentSessionStorage(path.join(root, 'pi-agent-sessions'));
    const sourceFile = (await storage.locate('conversation', first.started.providerSessionId, provider.id, workspace))!;
    const sourceBytes = await readFile(sourceFile);
    const sourceManager = (await installer.load()).SessionManager.open!(sourceFile) as any;
    const firstReply = sourceManager.getBranch().find((e: any) => e.type === 'message' && e.message.role === 'assistant' && e.message.stopReason === 'stop');
    const branchClient = makeClient();
    const fork = await branchClient.branchSession({ sourceSessionId: 'conversation', providerSessionId: first.started.providerSessionId,
      targetSessionId: 'branch', providerId: provider.id, workspacePath: workspace, entryId: firstReply.id });
    assert.equal(await branchClient.canResume('branch', fork.providerSessionId, provider.id, workspace), true);
    await assert.rejects(branchClient.branchSession({ sourceSessionId: 'conversation', providerSessionId: first.started.providerSessionId,
      targetSessionId: 'bad-binding', providerId: 'other', workspacePath: workspace }));
    await assert.rejects(branchClient.branchSession({ sourceSessionId: 'conversation', providerSessionId: first.started.providerSessionId,
      targetSessionId: 'branch', providerId: provider.id, workspacePath: workspace }));
    const child = await run(makeClient(), 'branch', '只在子会话补充 BETA', fork.providerSessionId);
    assert.equal(child.finished.exitStatus, 'completed', child.finished.errorMessage);
    assert.ok(JSON.stringify(requests.at(-1).input).includes('ALPHA'));
    assert.ok(!JSON.stringify(requests.at(-1).input).includes('配置后继续'));
    assert.deepEqual(await readFile(sourceFile), sourceBytes);
    assert.equal(await branchClient.canResume('conversation', first.started.providerSessionId, provider.id, workspace), true);
    mode = "tool";
    const rejected = await run(makeClient(), "denied", "执行工具", undefined, false);
    assert.equal(rejected.finished.exitStatus, "completed");
    assert.ok(requests.at(-1).input.some((m: any) => m.type === "function_call_output" && /拒绝/.test(JSON.stringify(m))));
    mode = "edit";
    await writeFile(path.join(workspace, "synthetic.txt"), "before\n");
    const edited = await run(makeClient(), "edited", "修改合成文件");
    assert.equal(edited.finished.exitStatus, "completed", edited.finished.errorMessage);
    assert.equal(await readFile(path.join(workspace, "synthetic.txt"), "utf8"), "after\n", JSON.stringify(edited.events));
    const editDone = edited.events.find(e => e.type === "output" && e.eventType === "pi-agent/toolSnapshot"
      && e.jsonPayload?.fileChanged === true);
    assert.equal(editDone?.type === "output" ? editDone.jsonPayload?.diffFormat : undefined, "unified");
    assert.match(editDone?.type === "output" ? editDone.jsonPayload?.diff : "", /-before\n\+after/);
    mode = "write";
    const written = await run(makeClient(), "written", "重写合成文件");
    assert.equal(await readFile(path.join(workspace, "synthetic.txt"), "utf8"), "rewritten\n");
    const writeDone = written.events.find(e => e.type === "output" && e.eventType === "pi-agent/toolSnapshot"
      && e.jsonPayload?.fileChanged === true);
    assert.match(writeDone?.type === "output" ? writeDone.jsonPayload?.diff : "", /-after\n\+rewritten/);
    assert.ok(written.events.some(e => e.type === "approval-requested" && e.toolName === "write"));
    const writeDenied = await run(makeClient(), "write-denied", "重写合成文件", undefined, false);
    assert.ok(!writeDenied.events.some(e => e.type === "output" && e.jsonPayload?.fileChanged));
    writeContent = 'historical line\n'.repeat(1000);
    const archived = await run(makeClient(), 'archived', '写入较大合成文本');
    assert.equal(archived.finished.exitStatus, 'completed');
    const archiveEvent = archived.events.find(e => e.type === 'output' && e.eventType === 'pi-agent/toolSnapshot'
      && (e.jsonPayload as any)?.diffContent) as Extract<PiAgentRuntimeEvent, { type: 'output' }>;
    assert.ok(archiveEvent);
    const ref = (archiveEvent.jsonPayload as any).diffContent.contentRef;
    await writeFile(path.join(workspace, 'synthetic.txt'), 'later external content');
    const retained = await contentStore.readAllRetained('archived', ref);
    assert.equal(retained.omittedBytes, 0);
    assert.match(retained.text, /\+historical line/);
    assert.ok(!retained.text.includes('later external content'));
    mode = 'text';
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4AWP4DwQACfsD/c8LaHIAAAAASUVORK5CYII=', 'base64');
    const imageFor = async (id: string): Promise<SessionAttachment> => {
      const relativePath = `.rcodex/attachments/${id}/synthetic.png`;
      await mkdir(path.dirname(path.join(workspace, relativePath)), { recursive: true });
      await writeFile(path.join(workspace, relativePath), png);
      return { id: 'synthetic', originalName: 'synthetic.png', kind: 'image', mimeType: 'image/png', size: png.length,
        relativePath, absolutePath: path.join(workspace, relativePath) };
    };
    const image = await imageFor('image');
    await writeFile(path.join(workspace, 'reference.txt'), 'SYNTHETIC_REFERENCE_CONTEXT');
    const context = { attachments: [image], workspaceFileRefs: [{ path: 'reference.txt', name: 'reference', size: 0, modifiedAt: '' }] };
    const imageRun = await run(makeClient(), 'image', '检查合成图片和引用', undefined, true, context);
    assert.equal(imageRun.finished.exitStatus, 'completed', imageRun.finished.errorMessage);
    const requestText = JSON.stringify(requests.at(-1).input);
    assert.match(requestText, /SYNTHETIC_REFERENCE_CONTEXT/);
    assert.match(requestText, /input_image/);
    assert.match(requestText, /data:image\/png;base64,/);
    await run(makeClient(), 'image', '恢复图像上下文', imageRun.started.providerSessionId);
    assert.match(JSON.stringify(requests.at(-1).input), /input_image/);
    const invalid = await imageFor('bad-image');
    const damaged = Buffer.from(png); damaged[damaged.length - 20] ^= 255;
    await writeFile(invalid.absolutePath, damaged);
    const beforeBad = requests.length;
    const rejectedImage = await run(makeClient(), 'bad-image', '损坏图片', undefined, true, { attachments: [invalid] });
    assert.equal(rejectedImage.finished.exitStatus, 'error');
    assert.match(rejectedImage.finished.errorMessage!, /图片无法解码/);
    assert.equal(requests.length, beforeBad);
    mode = "queue";
    const queuedClient = makeClient();
    const queueEvents: PiAgentRuntimeEvent[] = [];
    let resolveFinished!: () => void;
    const queueFinished = new Promise<void>(resolve => { resolveFinished = resolve; });
    const offQueue = queuedClient.onEvent(e => {
      queueEvents.push(e);
      if (e.type === "finished") resolveFinished();
    });
    await queuedClient.startTurn({ sessionId: "queue", workspacePath: workspace, prompt: "QUEUE_INITIAL" });
    while (!releaseQueue) await new Promise(resolve => setTimeout(resolve, 5));
    const queuedImage = await imageFor('queue');
    await queuedClient.steerSession("queue", "FOLLOW_SYNTHETIC", "follow-id", "followUp", { attachments: [queuedImage] });
    await queuedClient.steerSession("queue", "STEER_SYNTHETIC", "steer-id");
    await queuedClient.steerSession("queue", "STEER_SYNTHETIC", "steer-id");
    releaseQueue();
    await queueFinished;
    offQueue();
    const sent = queueEvents.filter(e => e.type === "output" && e.eventType === "pi-agent/inputStatus"
      && (e.jsonPayload as any).status === "sent");
    assert.deepEqual(sent.map(e => (e as any).jsonPayload.inputId), ["steer-id", "follow-id"]);
    assert.ok(JSON.stringify(requests.at(-1).input).includes("FOLLOW_SYNTHETIC"));
    assert.match(JSON.stringify(requests.at(-1).input), /input_image/);
    assert.equal(queueEvents.filter(e => e.type === "finished").length, 1);
    await assert.rejects(queuedClient.steerSession("queue", "late"), /暂不可插话/);
    mode = 'text';
    const compactSeed = await run(makeClient(), 'compact-summary', '准备合成上下文');
    const native = await installer.load();
    const compactClient = new PiAgentRuntimeClient({ dataDir: root } as GatewayConfig, () => provider, {
      agentDir, contentStore, sdkLoader: async () => ({ ...native, createAgentSession: async (options: any) => {
        // 测试只缩小保留窗口，使用真实 SDK compact 产生事件，压缩模型仍为本地合成服务。
        options.settingsManager.getCompactionKeepRecentTokens = () => 1;
        options.settingsManager.setCompactionEnabled(false);
        const created = await native.createAgentSession(options);
        const session = created.session as any;
        const prompt = session.prompt.bind(session);
        session.prompt = async (...args: any[]) => { await prompt(...args); await session.compact(); };
        return created;
      } }),
    });
    clients.push(compactClient); mode = 'compact';
    const compacted = await run(compactClient, 'compact-summary', '继续后压缩', compactSeed.started.providerSessionId);
    assert.equal(compacted.finished.exitStatus, 'completed', compacted.finished.errorMessage);
    const compactDone = compacted.events.find(e => e.type === 'output' && e.eventType === 'item/completed'
      && (e.jsonPayload as any)?.item?.type === 'contextCompaction') as any;
    assert.ok(compactDone?.jsonPayload.item.summaryContent);
    assert.ok(compactDone.jsonPayload.item.tokensBefore > 0);
    assert.equal(compactDone.jsonPayload.item.trigger, 'manual');
    const summary = await contentStore.readAllRetained('compact-summary', compactDone.jsonPayload.item.summaryContent.contentRef);
    assert.ok(summary.text.startsWith('真实 SDK 压缩上下文'));
    assert.ok(summary.text.length > 4000);
    assert.equal(summary.omittedBytes, 0);
    mode = "wait";
    const interrupted = await run(makeClient(), "cancelled", "等待请求");
    assert.equal(interrupted.finished.exitStatus, "cancelled");
    assert.equal(interrupted.events.filter(e => e.type === "finished").length, 1);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await contentStore.close();
    await rm(root, { recursive: true, force: true });
  }
});
