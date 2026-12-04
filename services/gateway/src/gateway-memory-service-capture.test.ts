import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { GatewayMemoryService } from "./gateway-memory-service.js";
import { GatewayMemoryStore } from "./gateway-memory-store.js";
import { MEMORY_CAPTURE_MAX_BYTES, MEMORY_CAPTURE_MAX_TURNS } from "./gateway-memory-capture-policy.js";
import type { MemoryTurnContext, PreparedMemory } from "./gateway-memory-types.js";
import type { OpenAiCompatibleProviderConfig } from "./provider-config.js";

const provider: OpenAiCompatibleProviderConfig = { id: "curator-fixture",type: "openai-compatible",providerName: "synthetic",
  displayName: "合成整理模型",enabled: true,baseUrl: "https://curator-fixture.invalid/v1",apiKey: "fixture-only",
  models: ["fixture"],defaultModel: "fixture",modelsSource: "manual",updatedAt: "2026-11-19",order: 0 };
interface CapturePayload { projectId: string | null; turns: Array<{ id: string; role: string; text: string }> }
interface Fixture {
  service: GatewayMemoryService;
  store: GatewayMemoryStore;
  requests: CapturePayload[];
  send(id: string,prompt: string,patch?: Partial<MemoryTurnContext>): Promise<{ context: MemoryTurnContext; prepared: PreparedMemory }>;
}

function reply(output: unknown): Response {
  return new Response(`data: ${JSON.stringify({ type: "response.completed",response: {
    status: "completed",output: [{ type: "message",role: "assistant",content: [{ type: "output_text",text: JSON.stringify(output) }] }],
    usage: { input_tokens: 123,output_tokens: 20,input_tokens_details: { cached_tokens: 0 } },
  } })}\n\n`,{ headers: { "content-type": "text/event-stream" } });
}

async function fixture(run: (fixture: Fixture) => Promise<void>,options: {
  captureQuietMs?: number;
  respond?: (input: CapturePayload) => unknown | Promise<unknown>;
} = {}): Promise<void> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(),"rcoding-memory-service-capture-"));
  const store = new GatewayMemoryStore(path.join(directory,"memory.sqlite"));
  const requests: CapturePayload[] = [];
  const service = new GatewayMemoryService(store,{ list: () => [provider],get: id => id === provider.id ? provider : undefined },{
    delayMs: 600_000,captureQuietMs: options.captureQuietMs,fetch: async (url,init) => {
      assert.equal(String(url),`${provider.baseUrl}/responses`);
      const body = JSON.parse(String(init?.body));
      assert.equal(body.model,provider.defaultModel); assert.equal(body.tools,undefined);
      const input: CapturePayload = JSON.parse(body.input[0].content); requests.push(input);
      return reply(options.respond ? await options.respond(input) : { memories: [] });
    },
  });
  try {
    await service.initialize();
    const current = (await service.configuration()).config!;
    await service.configure({ revision: current.revision,mode: "automatic",providerId: provider.id,model: provider.defaultModel });
    await run({ service,store,requests,send: async (id,prompt,patch = {}) => {
      const context: MemoryTurnContext = { sessionId: "session",providerId: "chat-provider",sourceId: id,
        turnId: `turn-${id}`,prompt,runtime: "assistant-api",...patch };
      const prepared = await service.prepare(context);
      await service.delivered(context,prepared);
      return { context,prepared };
    } });
  } finally { await service.close(); await fs.rm(directory,{ recursive: true,force: true }); }
}

test("服务送达后的连续原文持久合批，重复 ACK 不追加，六轮只发送一次实际整理请求",async () => {
  const fact = "以后请默认使用简体中文交流。",normalized = "用户偏好默认使用简体中文交流。";
  await fixture(async ({ service,store,requests,send }) => {
    const first = await send("first",fact);
    await service.delivered(first.context,first.prepared);
    await service.delivered(first.context,await service.prepare(first.context));
    assert.equal((await store.listJobs()).items[0].captureTurns?.length,1);
    await service.curator.flush(); assert.equal(requests.length,0);
    for (let i=1; i<MEMORY_CAPTURE_MAX_TURNS; i++) await send(`followup-${i}`,`这是本次编辑任务中的第${i}条补充。`);
    const before = (await store.listJobs()).items[0];
    assert.equal(before.captureTurns?.length,MEMORY_CAPTURE_MAX_TURNS);
    assert.equal((await store.listEntries()).total,0);
    await service.curator.flush();
    assert.equal(requests.length,1);
    assert.deepEqual(requests[0].turns.map(turn => turn.id),["first","followup-1","followup-2","followup-3","followup-4","followup-5"]);
    assert.ok(requests[0].turns.every(turn => turn.role === "user"));
    assert.equal(requests[0].turns[0].text,fact);
    const entries = await store.listEntries();
    assert.equal(entries.total,1); assert.equal(entries.items[0].text,normalized);
    assert.equal(entries.items[0].source.eventId,"first"); assert.equal(entries.items[0].source.excerpt,fact);
    assert.equal((await store.listJobs()).items[0].savedCount,1);
  },{ respond: input => ({ memories: [{ kind: "preference",scope: "personal",retention: "durable",
    sourceEventId: input.turns[0].id,subject: "交流语言",text: normalized,evidence: fact,aliases: [] }] }) });
});

test("服务生成的捕获键隔离会话、来源 Provider 与项目，不提前调用整理模型",async () => fixture(async ({ service,store,requests,send }) => {
  await send("original","我一般使用简短的中文答复。");
  await send("other-provider","我一般使用简短的中文答复。",{ providerId: "another-chat-provider" });
  await send("other-session","我一般使用简短的中文答复。",{ sessionId: "another-session" });
  await send("other-project","这个项目以后统一使用中文文档。",{ workspacePath: "/synthetic/memory-capture" });
  const jobs = await store.listJobs();
  assert.equal(jobs.total,4); assert.equal(new Set(jobs.items.map(job => job.captureKey)).size,4);
  assert.ok(jobs.items.every(job => job.captureTurns?.length === 1));
  assert.equal(jobs.items.filter(job => job.projectId !== null).length,1);
  await service.curator.flush(); assert.equal(requests.length,0);
}));

test("后续明确拒记撤销同会话缓冲，其他会话仍正常合批且请求没有被撤销原文",async () => fixture(async ({ service,store,requests,send }) => {
  const discarded = "这段特有资料随后会要求不保存。";
  await send("cancelled",discarded);
  await send("other-first","我平常使用中文交流。",{ sessionId: "other" });
  await send("refusal","不要保存刚才的资料。");
  const jobs = await store.listJobs();
  assert.equal(jobs.total,2);
  const cancelled = jobs.items.find(job => job.source.eventId === "cancelled")!;
  assert.equal(cancelled.state,"discarded"); assert.equal(cancelled.text,"");
  assert.deepEqual(cancelled.captureTurns,[]); assert.equal(cancelled.source.excerpt,"");
  for (let i=1; i<MEMORY_CAPTURE_MAX_TURNS; i++) await send(`other-${i}`,`其他会话的本次任务补充${i}。`,{ sessionId: "other" });
  await service.curator.flush();
  assert.equal(requests.length,1); assert.equal(requests[0].turns.length,MEMORY_CAPTURE_MAX_TURNS);
  assert.doesNotMatch(JSON.stringify(requests),/随后会要求不保存|不要保存刚才/);
  assert.equal((await store.listEntries()).total,0);
}));

test("超出24KB的最新发言撤销同窗口旧缓冲，完整原文不截断入队且其他窗口保留",async () => fixture(async ({ service,store,requests,send }) => {
  await send("old-fact","这是一段随后可能被长输入纠正的旧说法。");
  await send("other-fact","其他会话的原始事实。",{ sessionId: "other" });
  const large = "这".repeat(Math.floor(MEMORY_CAPTURE_MAX_BYTES/3)+1);
  assert.ok(Buffer.byteLength(large,"utf8") > MEMORY_CAPTURE_MAX_BYTES);
  await send("too-large",large);
  const jobs = await store.listJobs();
  assert.equal(jobs.total,2);
  assert.equal(jobs.items.find(job => job.source.eventId === "old-fact")?.state,"discarded");
  assert.equal(jobs.items.find(job => job.source.eventId === "old-fact")?.text,"");
  assert.equal(jobs.items.find(job => job.source.eventId === "other-fact")?.state,"pending");
  assert.equal(jobs.items.some(job => job.source.eventId === "too-large"),false);
  await service.curator.flush(); assert.equal(requests.length,0);
  await send("future-input","以后还是可以学习新的明确事实。");
  assert.equal((await store.listJobs({ state: "pending" })).total,2);
}));

test("关闭学习、单会话禁用以及切换手动或关闭模式都不会新增自动记忆",async () => fixture(async ({ service,store,requests,send }) => {
  await send("learning-disabled","以后请使用简体中文交流。",{ learningDisabled: true });
  await send("session-disabled","以后请使用简体中文交流。",{ memoryDisabled: true });
  assert.equal((await store.listJobs()).total,0);
  await send("pending-before-manual","以后请使用简体中文交流。");
  let current = (await service.configuration()).config!;
  await service.configure({ revision: current.revision,mode: "manual" });
  await send("manual","以后请使用简体中文交流。");
  current = (await service.configuration()).config!;
  await service.configure({ revision: current.revision,mode: "off" });
  await send("off","以后请使用简体中文交流。");
  const jobs = await store.listJobs();
  assert.equal(jobs.total,1); assert.equal(jobs.items[0].state,"discarded");
  await service.curator.flush();
  assert.equal(requests.length,0); assert.equal((await store.listEntries()).total,0);
}));

test("服务可保存月预算不限，已有实际消耗不会阻止下一次整理且计量继续累计",async () => fixture(async ({ service,store,requests,send }) => {
  const current = (await service.configuration()).config!;
  const configured = await service.configure({ revision: current.revision,monthlyTokenBudget: 0 });
  assert.equal(configured.config.monthlyTokenBudget,0);
  await send("unlimited-first","我平常使用简体中文交流。");
  await service.curator.flush();
  assert.equal(requests.length,1); assert.equal((await store.getStats()).usage.budgetUsedTokens,143);
  await send("unlimited-next","我平常希望答复简短一些。");
  await service.curator.flush();
  assert.equal(requests.length,2); assert.equal((await store.getStats()).usage.budgetUsedTokens,286);
  assert.equal((await store.getStats()).usage.measuredJobs,2);
},{ captureQuietMs: 0 }));

test("在途整理期间拒记，迟到的合成模型结果不会写入且实际调用用量仍保留",async () => {
  let announceRequest!: () => void,releaseResponse!: () => void;
  const requested = new Promise<void>(resolve => { announceRequest = resolve; });
  const released = new Promise<void>(resolve => { releaseResponse = resolve; });
  const fact = "以后请默认使用简体中文交流。";
  await fixture(async ({ service,store,send }) => {
    await send("running",fact);
    const flushing = service.curator.flush();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([requested,new Promise<never>((_,reject) => {
        timeout = setTimeout(() => reject(new Error("合成整理请求没有启动")),3000);
      })]);
      clearTimeout(timeout); timeout = undefined;
      const reserved = (await store.getStats()).usage.budgetUsedTokens;
      assert.ok(reserved > 0);
      await send("refuse-running","不要记住刚才的内容。");
      const job = (await store.listJobs()).items[0];
      assert.equal(job.state,"running"); assert.equal(job.text,""); assert.deepEqual(job.captureTurns,[]);
      assert.equal((await store.getStats()).usage.budgetUsedTokens,reserved);
    } finally { clearTimeout(timeout); releaseResponse(); await flushing; }
    assert.equal((await store.listEntries()).total,0);
    assert.equal((await store.listJobs()).items[0].state,"discarded");
    assert.equal((await store.getStats()).usage.budgetUsedTokens,143);
  },{ captureQuietMs: 0,respond: async input => {
    announceRequest(); await released;
    return { memories: [{ kind: "preference",scope: "personal",retention: "durable",sourceEventId: input.turns[0].id,
      subject: "交流语言",text: "用户偏好使用简体中文交流。",evidence: fact,aliases: [] }] };
  } });
});
