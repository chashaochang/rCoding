import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { GatewayMemoryStore } from "./gateway-memory-store.js";
import { GatewayMemoryService } from "./gateway-memory-service.js";
import { AssistantApiSessionService } from "./assistant-api-session-service.js";
import { AssistantApiTools } from "./assistant-api-tools.js";
import { AssistantSessionRuntime } from "./assistant-session-runtime.js";
import { SessionStore } from "./session-store.js";
import { SessionHistoryStore } from "./session-history.js";
import type { OpenAiCompatibleProviderConfig } from "./provider-config.js";
import type { RemoteSession } from "./session.js";

const provider = (id: string): OpenAiCompatibleProviderConfig => ({
  id, type: "openai-compatible", providerName: "fixture", displayName: id, enabled: true,
  baseUrl: `https://${id}.invalid/v1`, apiKey: "fixture-only", models: [`${id}-model`],
  defaultModel: `${id}-model`, modelsSource: "manual", updatedAt: "2026-11-19", order: 0,
});

function reply(text: string): Response {
  return new Response(`data: ${JSON.stringify({ type: "response.completed", response: {
    status: "completed", output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text }] }],
    usage: { input_tokens: 123, output_tokens: 20, input_tokens_details: { cached_tokens: 0 } },
  } })}\n\n`, { headers: { "content-type": "text/event-stream" } });
}

async function settled(sessions: SessionStore, id: string): Promise<RemoteSession> {
  for (let attempt = 0; attempt < 400; attempt++) {
    const session = sessions.getSessionById(id);
    if (session && ["completed", "failed", "cancelled"].includes(session.status)) return session;
    await setTimeout(5);
  }
  throw new Error(`合成会话未在限定时间内结束：${id}`);
}

test("真实SQLite贯通用户原文整理、跨会话请求召回、ACK计量与遗忘", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-memory-integration-"));
  const store = new GatewayMemoryStore(path.join(directory, "memory.sqlite"));
  const chatProvider = provider("chat-fixture"), curatorProvider = provider("curator-fixture");
  const providers = [chatProvider, curatorProvider];
  const source = "我的构建机地址是 192.0.2.10，构建目录是 /synthetic/build。";
  const normalized = "用户的构建机地址是 192.0.2.10，构建目录是 /synthetic/build。";
  const assistantOnly = "助手自行声称备用地址是 192.0.2.99。";
  const curatorRequests: Record<string, any>[] = [];
  const memory = new GatewayMemoryService(store, {
    list: () => providers, get: id => providers.find(item => item.id === id),
  }, { delayMs: 600000, captureQuietMs: 0, fetch: async (url, init) => {
    assert.equal(String(url), `${curatorProvider.baseUrl}/responses`);
    const body = JSON.parse(String(init?.body)); curatorRequests.push(body);
    assert.equal(body.model, curatorProvider.defaultModel);
    assert.equal(body.tools, undefined);
    const input = JSON.parse(body.input[0].content);
    assert.doesNotMatch(JSON.stringify(input), /192\.0\.2\.99/);
    const captured = input.turns?.find((turn: { text: string }) => turn.text === source);
    return reply(JSON.stringify({ memories: captured ? [{
      kind: "resource", scope: "personal", retention: "durable", sourceEventId: captured.id,
      subject: "构建机", text: normalized, aliases: ["构建机"], evidence: source,
      resource: { type: "server", name: "构建机", address: "192.0.2.10", directory: "/synthetic/build" },
    }] : [] }));
  } });
  const sessions = new SessionStore([]), history = new SessionHistoryStore();
  const files = new AssistantSessionRuntime(path.join(directory, "sessions"));
  const tools = new AssistantApiTools({ memoryRoot: path.join(directory, "legacy") });
  const chatRequests: Record<string, any>[] = [];
  let entryId: string | undefined;
  let mode: "source" | "recall" | "rejected" | "forgotten" = "source";
  let recallRequests = 0;
  const chat = new AssistantApiSessionService({ sessions, history, files, tools, gatewayMemory: memory,
    emit: message => { if (message.sessionId) history.append(message.sessionId, message); },
    fetch: async (url, init) => {
      assert.equal(String(url), `${chatProvider.baseUrl}/responses`);
      const body = JSON.parse(String(init?.body)); chatRequests.push(body);
      assert.equal(body.model, chatProvider.defaultModel);
      if (mode === "source") return reply(assistantOnly);
      if (mode === "recall") {
        // 返回 HTTP 响应之前尚未 ACK；首个空响应触发真实 harness 重试，计量仍只属于同一用户轮。
        assert.equal((await store.getEntry(entryId!))?.useCount, recallRequests === 0 ? 0 : 1);
        return reply(++recallRequests === 1 ? "" : "构建机位于 192.0.2.10。");
      }
      if (mode === "rejected") return new Response("合成拒绝", { status: 403 });
      return reply("目前没有可用的构建机资料。");
    },
  });
  const start = async (id: string, prompt: string) => {
    await files.ensureWorkspace(id);
    const session: RemoteSession = { id, sessionType: "assistant", provider: "codex", providerConfigId: chatProvider.id,
      title: id, workspacePath: "", status: "completed", command: "", args: [], prompt: "", createdAt: "", lastUpdatedAt: "" };
    await chat.start(session, chatProvider, prompt, [], `${id}-user`);
    return settled(sessions, id);
  };

  try {
    await memory.initialize();
    const current = await memory.configuration();
    assert.equal(current.available, true);
    await memory.configure({ revision: current.config!.revision, mode: "automatic",
      providerId: curatorProvider.id, model: curatorProvider.defaultModel, maxInputTokens: 6000 });

    assert.equal((await start("first", source)).status, "completed");
    const pending = await store.listJobs();
    assert.equal(pending.total, 1);
    assert.equal(pending.items[0].state, "pending");
    assert.equal(pending.items[0].text, source);
    assert.equal(pending.items[0].source.role, "user");
    assert.equal(pending.items[0].source.sessionId, "first");
    assert.doesNotMatch(JSON.stringify(pending), /192\.0\.2\.99/);
    await memory.curator.flush();
    assert.equal(curatorRequests.length, 1);
    assert.deepEqual(JSON.parse(curatorRequests[0].input[0].content).turns,
      [{ id: pending.items[0].source.eventId,role: "user",text: source }]);
    const learned = await store.listEntries();
    assert.equal(learned.total, 1);
    const entry = learned.items[0]; entryId = entry.id;
    assert.equal(entry.text, normalized);
    assert.equal(entry.source.excerpt, source);
    assert.equal(entry.useCount, 0);
    assert.equal(entry.resource?.address, "192.0.2.10");
    assert.equal(entry.resource?.directory, "/synthetic/build");

    mode = "recall";
    const recalled = await start("second", "构建机在哪里？");
    assert.equal(recalled.status, "completed");
    assert.equal(recalled.assistantTurnResult?.emptyRetries, 1);
    assert.equal(recallRequests, 2);
    const actual = chatRequests[1];
    assert.match(actual.instructions, /gateway_memory_reference/);
    assert.match(actual.instructions, /192\.0\.2\.10/);
    assert.match(actual.instructions, /\/synthetic\/build/);
    assert.doesNotMatch(actual.instructions, /192\.0\.2\.99/);
    assert.equal(actual.input.length, 1);
    assert.match(JSON.stringify(actual.input), /构建机在哪里/);
    assert.doesNotMatch(JSON.stringify(actual.input), /192\.0\.2\.10|192\.0\.2\.99/);
    assert.equal((await store.getEntry(entry.id))?.useCount, 1);

    mode = "rejected";
    assert.equal((await start("third", "构建机在哪里？")).status, "failed");
    assert.match(chatRequests.at(-1)!.instructions, /192\.0\.2\.10/);
    assert.equal((await store.getEntry(entry.id))?.useCount, 1);
    assert.equal((await store.listJobs()).items.some(job => job.source.sessionId === "third"), false);

    await memory.remove(entry.id, entry.version);
    mode = "forgotten";
    assert.equal((await start("fourth", "构建机在哪里？")).status, "completed");
    assert.doesNotMatch(JSON.stringify(chatRequests.at(-1)), /192\.0\.2\.10|\/synthetic\/build/);
    assert.equal(await store.getEntry(entry.id), null);
    await memory.curator.flush();
    assert.equal((await store.listEntries()).total, 0);
  } finally {
    for (const id of ["first", "second", "third", "fourth"]) await chat.interrupt(id);
    await memory.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
});
