import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import * as currentCurator from '../src/gateway-memory-curator.js';
import { GatewayMemoryStore } from '../src/gateway-memory-store.js';
import type { MemoryCandidate, MemoryEntry, MemoryJobFinish, MemorySource, MemoryStoreApi, MemoryUsage } from '../src/gateway-memory-types.js';
import { estimateMemoryTokens, redactMemorySecrets } from '../src/gateway-memory-validation.js';
import type { StoredProviderConfig } from '../src/provider-config.js';
import { MEMORY_EXTRACTION_BASELINE_IDS, MEMORY_EXTRACTION_EVAL_FIXTURES, type MemoryEvalFixture } from './memory-extraction-eval-fixtures.js';

// 用法：node --import tsx scripts/memory-extraction-eval.ts（只检查样本与预算，不调用模型）。
// 实际调用需显式 --live --provider-file <只读配置> --provider-id <ID>；绝不打开真实记忆库。
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const MAX_CALLS = 32, MAX_BUDGET = 100_000, MAX_INPUT = 6000, MAX_OUTPUT = 1200;
type CuratorModule = typeof currentCurator;
type CaptureTurn = { text: string; source: MemorySource };
interface Budget { calls: number; charged: number; unknownCalls: number; limit: number }
interface Evaluation {
  id: string; phase: string; category: string; passed: boolean; state: string; errorCode: string | null;
  expectedFacts: number; retainedFacts: number; falsePositives: number; missedFacts: number; sourceErrors: number;
  forbiddenMatches: number; candidateCount: number; rawCandidateCount: number | null; usage: MemoryUsage;
  elapsedMs: number; budgetCharged: number; modelOutput: string; candidates: MemoryCandidate[];
  entries: MemoryEntry[]; rationale: string; instructionHash: string | null; requestHash: string | null;
}

function turnsFor(fixture: MemoryEvalFixture): CaptureTurn[] {
  return fixture.turns.map((text, index) => ({ text, source: {
    eventId: `eval:${fixture.id}:${index}`, sessionId: `eval:${fixture.id}`, turnId: String(index), role: 'user',
    excerpt: text, observedAt: new Date(Date.UTC(2026, 10, 19, 0, index)).toISOString(),
  } }));
}
function matchesSignals(text: string, groups: string[][]): boolean {
  const normalized = text.normalize('NFKC').toLowerCase();
  return groups.every(group => group.some(term => normalized.includes(term.normalize('NFKC').toLowerCase())));
}
function score(fixture: MemoryEvalFixture, entries: MemoryEntry[], ids: Map<string, string>, turns: CaptureTurn[]) {
  const unmatched = new Set(entries.map((_, index) => index));
  let missedFacts = 0;
  for (const expected of fixture.expected) {
    const found = [...unmatched].find(index => {
      const entry = entries[index]!;
      return entry.scope === expected.scope && matchesSignals(entry.text, expected.textSignals)
        && matchesSignals(entry.source.excerpt, expected.evidenceSignals)
        && (!expected.targetKey || entry.id === ids.get(expected.targetKey));
    });
    if (found === undefined) missedFacts++; else unmatched.delete(found);
  }
  const sourceErrors = entries.filter(entry => !turns.some(turn => turn.source.eventId === entry.source.eventId
    && turn.text.includes(entry.source.excerpt) && entry.source.excerpt.length >= 3)).length;
  const forbiddenMatches = entries.filter(entry => (fixture.forbiddenText ?? []).some(text => entry.text.includes(text))).length;
  return { falsePositives: unmatched.size, missedFacts, sourceErrors, forbiddenMatches };
}
async function readBounded(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder(); let result = '';
  try {
    while (result.length < 131072) {
      const next = await reader.read();
      if (next.done) break;
      result += decoder.decode(next.value, { stream: true }).slice(0, 131072 - result.length);
    }
  } finally { await reader.cancel().catch(() => undefined); }
  return result;
}
function outputFromSse(text: string): string {
  let delta = '', completed = '';
  for (const frame of text.split(/\r?\n\r?\n/)) {
    const payload = frame.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
    if (!payload || payload === '[DONE]') continue;
    try {
      const event = JSON.parse(payload);
      if (event.type === 'response.output_text.delta' && typeof event.delta === 'string') delta += event.delta;
      if (event.type === 'response.completed') completed = (event.response?.output ?? []).flatMap((item: any) =>
        item.type === 'message' ? (item.content ?? []).filter((content: any) => content.type === 'output_text').map((content: any) => content.text) : []).join('');
    } catch { /* 畸形帧交由实际客户端判失败，这里仅记录可读的模型输出。 */ }
  }
  return completed || delta;
}
function countRawCandidates(text: string): number | null {
  try {
    const value = JSON.parse(text.replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/, ''));
    return Array.isArray(value?.memories) ? value.memories.length : null;
  } catch { return null; }
}
async function sourceHash(filename: string): Promise<string> {
  return createHash('sha256').update(await readFile(filename)).digest('hex');
}

export async function runCase(fixture: MemoryEvalFixture, phase: string, module: CuratorModule,
  provider: StoredProviderConfig, model: string, directory: string, budget: Budget,
  networkFetch: typeof fetch = fetch): Promise<Evaluation> {
  const started = Date.now(), turns = turnsFor(fixture);
  // mkdtemp 创建的独立目录使每个样本拥有独立事务、版本和来源；没有生产 DB 路径参数。
  const store = new GatewayMemoryStore(path.join(directory, `${phase}-${fixture.id}.sqlite`));
  let curator: InstanceType<CuratorModule['GatewayMemoryCurator']> | undefined;
  let finish: MemoryJobFinish | undefined, reserved = 0, charged = 0, settled = false;
  let requestError: string | null = null;
  let instructionHash: string | null = null, requestHash: string | null = null;
  const responses: Promise<string>[] = [];
  try {
    await store.ready();
    const project = fixture.project ? await store.saveProject({ name: '合成评估项目', workspacePaths: [] }) : null;
    const existing = new Map<string, MemoryEntry>();
    for (const previous of fixture.existing ?? []) {
      const entry = await store.saveEntry({ kind: previous.kind, scope: previous.scope, projectId: previous.scope === 'project' ? project!.id : null,
        subject: previous.subject, text: previous.text, aliases: [], source: {
          eventId: `existing:${fixture.id}:${previous.key}`, role: 'manual', excerpt: previous.text, observedAt: '2026-11-18T00:00:00.000Z',
        } });
      existing.set(previous.key, entry);
    }
    const oldSettings = await store.getSettings();
    const settings = await store.updateSettings({ mode: 'automatic', providerId: provider.id, model,
      monthlyTokenBudget: MAX_BUDGET, maxInputTokens: MAX_INPUT, maxOutputTokens: MAX_OUTPUT }, oldSettings.revision);
    const wrapped = new Proxy(store, { get(target, property) {
      if (property === 'finishJob') return async (value: MemoryJobFinish) => {
        finish = value;
        if (reserved && !settled) {
          const known = value.usage.inputTokens !== null && value.usage.outputTokens !== null;
          charged = known ? value.usage.inputTokens! + value.usage.outputTokens! : reserved;
          budget.charged += charged; if (!known) budget.unknownCalls++; settled = true;
        }
        return target.finishJob(value);
      };
      const value = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    } }) as MemoryStoreApi;
    const recordedFetch: typeof fetch = async (url, init) => {
      const request = JSON.parse(String(init?.body));
      instructionHash = createHash('sha256').update(String(request.instructions)).digest('hex');
      requestHash = createHash('sha256').update(JSON.stringify({ instructions: request.instructions, input: request.input })).digest('hex');
      reserved = estimateMemoryTokens(JSON.stringify({ instructions: request.instructions, input: request.input })) + 32 + MAX_OUTPUT;
      if (budget.calls >= MAX_CALLS || budget.charged + reserved > budget.limit) {
        reserved = 0; requestError = 'evaluation_budget_exhausted'; throw new Error(requestError);
      }
      budget.calls++;
      const response = await networkFetch(url, init);
      if (response.ok) responses.push(readBounded(response.clone()).catch(() => ''));
      return response;
    };
    curator = new module.GatewayMemoryCurator(wrapped, { get: id => id === provider.id ? provider : undefined, list: () => [provider] },
      { fetch: recordedFetch, delayMs: 0 });
    let queuedId: string | undefined;
    for (const [index, turn] of turns.entries()) {
      // 与真实入口一样逐轮入队；最后一轮结束静默窗口，不绕过仓储的 claim/finish。
      const job = await store.enqueueJob({ dedupeKey: `eval:${phase}:${fixture.id}:${index}`, text: turn.text,
        projectId: project?.id ?? null, source: turn.source, reason: 'automatic', policyRevision: settings.revision,
        providerId: provider.id, model, reservedTokens: MAX_INPUT + MAX_OUTPUT,
        captureKey: `eval:${phase}:${fixture.id}`, captureTurns: [turn],
        readyAt: index === turns.length - 1 ? '2000-01-01T00:00:00.000Z' : new Date(Date.now() + 120_000).toISOString() });
      if (!job || (queuedId && queuedId !== job.id)) throw new Error('evaluation_capture_not_merged');
      queuedId = job.id;
    }
    await curator.flush();
    const finalJob = (await store.listJobs({ limit: 1 })).items[0]!;
    const active = (await store.listEntries({ limit: 100 })).items;
    const before = new Map([...existing.values()].map(entry => [entry.id, entry.version]));
    const changed = active.filter(entry => before.get(entry.id) !== entry.version);
    const ids = new Map([...existing].map(([key, entry]) => [key, entry.id]));
    const result = score(fixture, changed, ids, turns);
    const modelOutput = (await Promise.all(responses)).map(outputFromSse).join('\n');
    const safeOutput = redactMemorySecrets(modelOutput.replaceAll(provider.apiKey!, '[已隐藏凭据]'));
    return { id: fixture.id, phase, category: fixture.category,
      passed: finalJob.state === 'completed' && Object.values(result).every(value => value === 0),
      state: finalJob.state, errorCode: requestError ?? finalJob.errorCode, expectedFacts: fixture.expected.length,
      retainedFacts: changed.length, ...result, candidateCount: finish?.candidates?.length ?? 0,
      rawCandidateCount: countRawCandidates(modelOutput), usage: finalJob.usage, elapsedMs: Date.now() - started,
      budgetCharged: charged, modelOutput: safeOutput, candidates: finish?.candidates ?? [], entries: changed,
      rationale: fixture.rationale, instructionHash, requestHash };
  } finally {
    if (reserved && !settled) { budget.charged += reserved; budget.unknownCalls++; }
    await curator?.stop(); await store.close();
  }
}

function summary(results: Evaluation[]) {
  return { cases: results.length, passed: results.filter(result => result.passed).length,
    falsePositiveCases: results.filter(result => result.falsePositives > 0).length,
    falsePositives: results.reduce((sum, result) => sum + result.falsePositives, 0),
    missedFactCases: results.filter(result => result.missedFacts > 0).length,
    missedFacts: results.reduce((sum, result) => sum + result.missedFacts, 0),
    sourceErrors: results.reduce((sum, result) => sum + result.sourceErrors, 0),
    failedCalls: results.filter(result => result.state !== 'completed').length,
    inputTokens: results.some(result => result.usage.inputTokens === null) ? null : results.reduce((sum, result) => sum + result.usage.inputTokens!, 0),
    outputTokens: results.some(result => result.usage.outputTokens === null) ? null : results.reduce((sum, result) => sum + result.usage.outputTokens!, 0),
    elapsedMs: results.reduce((sum, result) => sum + result.elapsedMs, 0) };
}

async function main() {
  const { values } = parseArgs({ options: {
    live: { type: 'boolean', default: false }, 'provider-file': { type: 'string' }, 'provider-id': { type: 'string' },
    model: { type: 'string', default: 'gpt-6.1-sol' }, 'baseline-module': { type: 'string' }, ids: { type: 'string' },
    output: { type: 'string', default: path.join(ROOT, 'dist/review/memory-extraction-20261119/model-eval.json') },
    'token-budget': { type: 'string', default: String(MAX_BUDGET) },
  } });
  const selectedIds = values.ids ? new Set(values.ids.split(',').filter(Boolean)) : null;
  const fixtures = MEMORY_EXTRACTION_EVAL_FIXTURES.filter(fixture => !selectedIds || selectedIds.has(fixture.id));
  if (!fixtures.length || (selectedIds && selectedIds.size !== fixtures.length)) throw new Error('评估场景 ID 不存在');
  const budget: Budget = { calls: 0, charged: 0, unknownCalls: 0, limit: Number(values['token-budget']) };
  if (!Number.isSafeInteger(budget.limit) || budget.limit < 1 || budget.limit > MAX_BUDGET) throw new Error('评估预算必须为 1 至 100000');
  const output = path.resolve(values.output!);
  await mkdir(path.dirname(output), { recursive: true });
  const fixtureHash = await sourceHash(fileURLToPath(new URL('./memory-extraction-eval-fixtures.ts', import.meta.url)));
  const currentHash = await sourceHash(fileURLToPath(new URL('../src/gateway-memory-curator.ts', import.meta.url)));
  if (!values.live) {
    const inputChecks = fixtures.map(fixture => {
      const turns = turnsFor(fixture), text = turns.map(turn => turn.text).join('\n\n');
      const built = currentCurator.buildMemoryCuratorInput(text, fixture.project ? 'eval-project' : null, [], MAX_INPUT, turns);
      const estimatedInput = estimateMemoryTokens(JSON.stringify({ instructions: built.instructions,
        input: [{ role: 'user', content: built.content }] })) + 32;
      return { id: fixture.id, turns: turns.length, expectedFacts: fixture.expected.length, estimatedInput,
        withinBudget: estimatedInput <= MAX_INPUT, rationale: fixture.rationale };
    });
    await writeFile(output, JSON.stringify({ mode: 'input-check-only', fixtureHash, currentHash,
      modelCalls: 0, inputChecks }, null, 2) + '\n');
    console.log(JSON.stringify({ mode: 'input-check-only', cases: inputChecks.length, modelCalls: 0,
      withinBudget: inputChecks.every(item => item.withinBudget), output }));
    return;
  }
  if (!values['provider-file'] || !values['provider-id']) throw new Error('真实模型评估必须指定只读 Provider 文件及 ID');
  // 不实例化会迁移/保存配置的 Provider service；只在内存中读取选定服务。
  const providers: StoredProviderConfig[] = JSON.parse(await readFile(path.resolve(values['provider-file']), 'utf8'));
  const provider = providers.find(item => item.id === values['provider-id']);
  if (!currentCurator.canCurateMemory(provider) || !provider || !currentCurator.availableMemoryModels(provider).includes(values.model!)) {
    throw new Error('指定 Provider 或模型不可用于记忆整理');
  }
  const baselinePath = values['baseline-module'] ? path.resolve(values['baseline-module']) : null;
  const baseline: CuratorModule | null = baselinePath ? await import(pathToFileURL(baselinePath).href) : null;
  const plannedCalls = fixtures.length + (baseline ? fixtures.filter(fixture => MEMORY_EXTRACTION_BASELINE_IDS.has(fixture.id)).length : 0);
  if (plannedCalls > MAX_CALLS) throw new Error('计划调用次数超过 32 次上限');
  const directory = await mkdtemp(path.join(tmpdir(), 'rcoding-memory-extraction-eval-'));
  const results: Evaluation[] = [];
  const report = async () => {
    const current = results.filter(result => result.phase === 'current'), old = results.filter(result => result.phase === 'baseline');
    await writeFile(output, JSON.stringify({ mode: 'live-isolated', timestamp: new Date().toISOString(), model: values.model,
      fixtureHash, currentHash, baselineHash: baselinePath ? await sourceHash(baselinePath) : null,
      limits: { maxCalls: MAX_CALLS, maxBudget: budget.limit, timeoutMs: 90000, concurrency: 1, maxInput: MAX_INPUT, maxOutput: MAX_OUTPUT },
      plannedCalls, budget, databaseDirectory: directory, current: summary(current), baseline: summary(old), results }, null, 2) + '\n');
  };
  evaluation: for (const phase of baseline ? ['baseline', 'current'] : ['current']) {
    for (const fixture of fixtures) {
      if (phase === 'baseline' && !MEMORY_EXTRACTION_BASELINE_IDS.has(fixture.id)) continue;
      const result = await runCase(fixture, phase, phase === 'baseline' ? baseline! : currentCurator,
        provider, values.model!, directory, budget);
      results.push(result); await report();
      console.log(JSON.stringify({ phase, id: result.id, passed: result.passed, state: result.state,
        falsePositives: result.falsePositives, missedFacts: result.missedFacts, elapsedMs: result.elapsedMs, calls: budget.calls, budgetCharged: budget.charged }));
      // 网络、模型格式或预算失败先停下，保留已完成证据，避免批量浪费调用。
      if (result.state !== 'completed') break evaluation;
    }
  }
  console.log(JSON.stringify({ current: summary(results.filter(result => result.phase === 'current')),
    baseline: summary(results.filter(result => result.phase === 'baseline')), budget, output }));
  const current = results.filter(result => result.phase === 'current');
  if (current.length !== fixtures.length || current.some(result => !result.passed)) process.exitCode = 1;
}

// 导入 runCase 做合成链路检查不会自动读配置、写报告或调用模型。
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error instanceof Error ? error.message : '记忆评估失败'); process.exitCode = 1; });
}
