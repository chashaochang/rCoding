import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { GatewayMemoryCurator, buildMemoryCuratorInput, parseMemoryCandidates } from './gateway-memory-curator.js';
import { DEFAULT_MEMORY_SETTINGS, type MemoryEntry, type MemoryJob, type MemoryJobFinish, type MemoryStoreApi } from './gateway-memory-types.js';
import type { OpenAiCompatibleProviderConfig } from './provider-config.js';
import { estimateMemoryTokens } from './gateway-memory-validation.js';

const provider: OpenAiCompatibleProviderConfig = { id: 'model', type: 'openai-compatible', providerName: 'fixture', displayName: 'Fixture',
  enabled: true, baseUrl: 'https://fixture.invalid/v1', apiKey: 'fixture-key', models: ['model'], defaultModel: 'model', modelsSource: 'manual', order: 0, updatedAt: '' };
const settings = { ...DEFAULT_MEMORY_SETTINGS, mode: 'automatic' as const, providerId: provider.id, model: 'model' };
const job = (id: string, text = '以后使用中文交流'): MemoryJob => ({ id, text, reason: 'automatic', projectId: null, source: {
  eventId: id, role: 'user', excerpt: text, observedAt: '2026-11-19T00:00:00.000Z' }, dedupeKey: id, policyRevision: 1,
  providerId: provider.id, model: 'model', reservedTokens: 7200, state: 'running', createdAt: '', startedAt: '', finishedAt: null,
  usage: { inputTokens: null, outputTokens: null, cachedInputTokens: null }, savedCount: 0, errorCode: null });
const entry = (id: string): MemoryEntry => ({ id, version: 1, kind: 'decision', scope: 'personal', projectId: null,
  subject: '已有工作习惯', text: '以后构建前检查已有发布记录。'.repeat(20), aliases: [], source: job(id).source,
  createdAt: '', updatedAt: '', useCount: 0, lastUsedAt: null });
function response(events: unknown[]) { return new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('')); }
const completed = (text = '{"memories":[]}') => response([{ type: 'response.completed', response: { status: 'completed', output: [
  { type: 'message', content: [{ type: 'output_text', text }] }] } }]);
async function until(condition: () => boolean, timeout = 500) {
  const end = Date.now() + timeout;
  while (!condition() && Date.now() < end) await delay(2);
  assert.ok(condition(), '后台处理未在有界等待内完成');
}
function storeFixture(jobs: MemoryJob[] = []) {
  const finishes: MemoryJobFinish[] = [];
  const store = { getSettings: async () => settings, searchEntries: async () => [],
    claimJob: async () => jobs.shift() ?? null,
    finishJob: async (value: MemoryJobFinish) => { finishes.push(value); return { ...job(value.id), ...value }; },
  } as unknown as MemoryStoreApi;
  return { store, finishes };
}
const providers = { list: () => [provider], get: () => provider };

test('整理输入预算包含固定指令、旧条目、JSON双重转义及消息封装', () => {
  const original = '路径 "C:\\build\\new"\n'.repeat(1000);
  const result = buildMemoryCuratorInput(original, null, Array.from({ length: 8 }, (_, i) => entry(String(i))), 6000);
  const encoded = JSON.stringify({ instructions: result.instructions, input: [{ role: 'user', content: result.content }] });
  assert.ok(estimateMemoryTokens(encoded) + 32 <= 6000);
  assert.notEqual(result.input, original);
  assert.equal(JSON.parse(result.content).input, result.input);
  assert.deepEqual(JSON.parse(result.content).existing.map((value: any) => value.id), result.existing.map(value => value.id));
  assert.ok(result.input.length > 100);
});

test('整理失败事件已经返回的usage仍记录到失败任务', async () => {
  const f = storeFixture([job('failed')]);
  const curator = new GatewayMemoryCurator(f.store, providers, { fetch: async () => response([
    { type: 'response.failed', response: { error: { message: 'failure' }, usage: { input_tokens: 321, output_tokens: 12,
      input_tokens_details: { cached_tokens: 45 } } } },
  ]) });
  try { await curator.flush(); } finally { await curator.stop(); }
  assert.equal(f.finishes[0]!.state, 'failed');
  assert.deepEqual(f.finishes[0]!.usage, { inputTokens: 321, outputTokens: 12, cachedInputTokens: 45 });
});

test('claim在途收到wake后仍会再读取队列，不丢掉刚提交的任务', async () => {
  const f = storeFixture();
  let release!: () => void, claims = 0;
  const first = new Promise<void>(resolve => { release = resolve; });
  f.store.claimJob = async () => { claims++; if (claims === 1) { await first; return null; } return claims === 2 ? job('new') : null; };
  const curator = new GatewayMemoryCurator(f.store, providers, { delayMs: 0, fetch: async () => completed() });
  try {
    const flushing = curator.flush(); await until(() => claims === 1);
    curator.wake(); release(); await flushing;
    await until(() => f.finishes.length === 1);
  } finally { await curator.stop(); }
});

test('预算重新可用后无需新enqueue，低频恢复会处理持久pending队列', async () => {
  const f = storeFixture(); let eligible = false, claimed = false, claims = 0;
  f.store.claimJob = async () => { claims++; if (!eligible || claimed) return null; claimed = true; return job('next-month'); };
  const curator = new GatewayMemoryCurator(f.store, providers, { delayMs: 0, recoveryMs: 20, fetch: async () => completed() });
  try {
    curator.start(); await until(() => claims > 0); eligible = true;
    await until(() => f.finishes.length === 1);
  } finally { await curator.stop(); }
});

test('已有记忆只能使用正文之后的余量，已接受资料不会被挤掉', () => {
  const original = '以后构建目录使用 /synthetic/build。'.repeat(38);
  const without = buildMemoryCuratorInput(original, null, [], 6000);
  assert.equal(without.input, original);
  const withExisting = buildMemoryCuratorInput(original, null, Array.from({ length: 8 }, (_, i) => entry(String(i))), 6000);
  assert.equal(withExisting.input, original);
  assert.ok(withExisting.existing.length < 8);
  assert.throws(() => buildMemoryCuratorInput('一条资料', null, [], 20), /memory_input_budget_too_small/);
});

test('自动整理超预算整轮不裁剪为事实，不发起模型调用', async () => {
  const unseen = '以后改用法语交流';
  const current = job('bounded', '环境资料。'.repeat(2000) + unseen);
  const f = storeFixture([current]);
  let sent: any;
  const curator = new GatewayMemoryCurator(f.store, providers, { fetch: async (_url, init) => {
    sent = JSON.parse(String(init?.body));
    return completed(JSON.stringify({ memories: [{ kind: 'preference', scope: 'personal', subject: '语言', text: unseen, aliases: [], evidence: unseen }] }));
  } });
  try { await curator.flush(); } finally { await curator.stop(); }
  assert.equal(sent, undefined);
  assert.deepEqual(f.finishes[0]!.candidates, []);
  assert.deepEqual(f.finishes[0]!.usage, { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 });
});

test('只允许修正实际发送的旧条目，超长手工资料失败且不调用模型', async () => {
  const current = job('reference', '以后改用法语交流');
  const f = storeFixture([current]);
  f.store.searchEntries = async () => [entry('visible')];
  const curator = new GatewayMemoryCurator(f.store, providers, { fetch: async () => completed(JSON.stringify({ memories: [
    { kind: 'preference', scope: 'personal', subject: '语言', text: current.text, aliases: [], evidence: current.text, targetId: 'never-sent' },
  ] })) });
  try { await curator.flush(); } finally { await curator.stop(); }
  assert.deepEqual(f.finishes[0]!.candidates, []);
  const imported = { ...job('too-long', '资料'.repeat(10000)), reason: 'import' as const };
  const g = storeFixture([imported]); let calls = 0;
  const importing = new GatewayMemoryCurator(g.store, providers, { fetch: async () => { calls++; return completed(); } });
  try { await importing.flush(); } finally { await importing.stop(); }
  assert.equal(calls, 0);
  assert.equal(g.finishes[0]!.errorCode, 'memory_input_budget_exceeded');
});

test('连续唤醒与超过单批数量保持模型请求单并发，停止后无额外请求', async () => {
  const f = storeFixture(Array.from({ length: 23 }, (_, i) => job(String(i))));
  let active = 0, maximum = 0, calls = 0;
  const curator = new GatewayMemoryCurator(f.store, providers, { delayMs: 0, recoveryMs: 10, fetch: async () => {
    calls++; active++; maximum = Math.max(maximum, active); curator.wake(); await delay(1); active--; return completed();
  } });
  try {
    curator.start(); curator.wake(); curator.wake();
    await until(() => f.finishes.length === 23, 1500);
    await curator.stop(); curator.wake(); await delay(15);
    assert.equal(calls, 23); assert.equal(maximum, 1);
  } finally { await curator.stop(); }
});

test('停止发生在claim等待期间时，不再开启新的外部整理请求', async () => {
  const f = storeFixture();
  let release!: () => void, claims = 0, calls = 0;
  const claimed = new Promise<void>(resolve => { release = resolve; });
  f.store.claimJob = async () => { claims++; await claimed; return job('shutdown'); };
  const curator = new GatewayMemoryCurator(f.store, providers, { fetch: async () => { calls++; return completed(); } });
  const flushing = curator.flush(); await until(() => claims === 1);
  const stopping = curator.stop(); release(); await Promise.all([flushing, stopping]);
  assert.equal(calls, 0);
});


test('模型虚构的正文地址不能借真实证据入库，资源字段和别名仍受原文约束', () => {
  const evidence = '测试构建机地址 192.0.2.10，账号 builder。';
  const value = { kind: 'resource', scope: 'personal', retention: 'durable',
    subject: '测试构建机', text: '生产主机已迁移到 198.51.100.10', evidence,
    aliases: ['构建机', 'production'], resource: { type: 'server', name: '构建机', address: '198.51.100.10',
      username: 'builder', directory: '/invented/path', environment: '生产', credentialRef: 'invented.env TOKEN' } };
  assert.deepEqual(parseMemoryCandidates(JSON.stringify({ memories: [value] }), job('evidence', evidence), []), []);
  const candidates = parseMemoryCandidates(JSON.stringify({ memories: [{ ...value, text: evidence }] }), job('evidence', evidence), []);
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0]!.entry.text, evidence);
  assert.deepEqual(candidates[0]!.entry.aliases, ['构建机']);
  assert.deepEqual(candidates[0]!.entry.resource, { type: 'server', name: '构建机', username: 'builder' });
});

test('项目专属原句不能因没有绑定项目被提升为个人记忆', () => {
  const evidence = '这个项目的构建目录是 /synthetic/one';
  const value = { kind: 'decision', scope: 'personal', retention: 'durable', subject: '构建目录', text: evidence, evidence, aliases: [] };
  assert.deepEqual(parseMemoryCandidates(JSON.stringify({ memories: [value] }), job('unbound', evidence), []), []);
  const scoped = parseMemoryCandidates(JSON.stringify({ memories: [{ ...value, scope: 'project' }] }),
    { ...job('bound', evidence), projectId: 'project' }, []);
  assert.equal(scoped[0]?.entry.projectId, 'project');
});

test('一次性要求不成为常驻偏好或无期限临时记忆', () => {
  const evidence = '这次我先不发版';
  for (const kind of ['preference', 'temporary']) {
    assert.deepEqual(parseMemoryCandidates(JSON.stringify({ memories: [{ kind, scope: 'personal', subject: '发布', text: evidence, evidence }] }),
      job('once', evidence), []), []);
  }
});
