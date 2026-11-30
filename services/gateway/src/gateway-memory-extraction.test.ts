import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMemoryCuratorInput, parseMemoryCandidates } from './gateway-memory-curator.js';
import type { MemoryJob, MemorySource } from './gateway-memory-types.js';
import { estimateMemoryTokens, redactMemorySecrets } from './gateway-memory-validation.js';

const source = (eventId: string, text: string): MemorySource => ({ eventId, sessionId: 'conversation', turnId: eventId,
  role: 'user', excerpt: text, observedAt: '2026-11-19T06:00:00.000Z' });
const job = (texts: string[], projectId: string | null = null): MemoryJob => ({ id: 'capture', dedupeKey: 'capture',
  text: texts.join('\n'), source: source('event-0', texts[0]!), projectId, reason: 'automatic', policyRevision: 1,
  providerId: 'provider', model: 'model', reservedTokens: 7200, state: 'running', createdAt: '', startedAt: '', finishedAt: null,
  usage: { inputTokens: null, outputTokens: null, cachedInputTokens: null }, savedCount: 0, errorCode: null,
  captureTurns: texts.map((text, i) => ({ text, source: source(`event-${i}`, text) })),
});
const candidate = (evidence: string, overrides: Record<string, unknown> = {}) => ({ kind: 'preference', scope: 'personal',
  retention: 'durable', sourceEventId: 'event-0', subject: '使用偏好', text: evidence, evidence, aliases: [], ...overrides });
const parse = (values: unknown[], current: MemoryJob) => parseMemoryCandidates(JSON.stringify({ memories: values }), current, []);

test('候选必须通过持续性契约，旧的decision标签不能直接成为长期记忆', () => {
  for (const text of ['调整项目归属 这种功能都可以去除了。',
    '然后合并一些功能块，现在tab太多了，我希望这个记忆页面，用户除了配置模型，其他操作都弱化。',
    '去除星系图上的提示文案，没有记忆的文案也隐藏']) {
    assert.deepEqual(parse([{ kind: 'decision', scope: 'project', subject: '界面', text, evidence: text }], job([text], 'project')), []);
    assert.deepEqual(parse([candidate(text, { kind: 'decision', scope: 'project', retention: 'task' })], job([text], 'project')), []);
  }
});

test('规范化正文与逐字证据分开，来源绑定到实际发言轮次', () => {
  const texts = ['把这个按钮缩小一点。', '我主要玩街机游戏。'];
  const [result] = parse([candidate(texts[1]!, { sourceEventId: 'event-1', text: '用户主要玩街机游戏。' })], job(texts));
  assert.equal(result?.entry.text, '用户主要玩街机游戏。');
  assert.equal(result?.entry.source.eventId, 'event-1');
  assert.equal(result?.entry.source.excerpt, texts[1]);
  assert.deepEqual(parse([candidate(texts[1]!, { sourceEventId: 'event-0' })], job(texts)), []);
});

test('原句属于提问或假设时，不能只摘取中间片段当成事实', () => {
  const evidence = '服务器使用 192.0.2.10';
  for (const full of [`如果${evidence}，是不是会更快？`, `请问${evidence}合适吗？`, `假设${evidence}。`, `我们先假设${evidence}。`]) {
    for (const kind of ['resource', 'decision', 'experience', 'preference']) {
      assert.deepEqual(parse([candidate(evidence, { kind })], job([full])), []);
    }
  }
});

test('规范化事实中的新地址、目录和账号不能借用真实证据混入', () => {
  const evidence = '我的构建机地址是 192.0.2.10，账号 builder，目录 /srv/build。';
  for (const text of ['用户构建机地址为 198.51.100.10。', '用户构建目录是 /invented/path。', '用户构建机账号是 root。']) {
    assert.deepEqual(parse([candidate(evidence, { kind: 'resource', text })], job([evidence])), []);
  }
  assert.equal(parse([candidate(evidence, { kind: 'resource', text: '用户构建机为 192.0.2.10，账号 builder，目录 /srv/build。' })], job([evidence])).length, 1);
  const device = '我的 ATV 已安装 RetroArch。';
  assert.deepEqual(parse([candidate(device, { kind: 'resource', text: 'The user has installed PPSSPP on ATV.' })], job([device])), []);
  assert.deepEqual(parse([candidate(device, { kind: 'resource', subject: '已安装 PPSSPP' })], job([device])), []);
});

test('未发送的已有记忆或其他轮次不能充当新事实证据', () => {
  const evidence = '我的 ATV 已经安装 RetroArch。';
  assert.deepEqual(parse([candidate(evidence)], job(['好的，继续。'])), []);
  const current = job([evidence]); current.captureTurns![0]!.source.role = 'tool';
  assert.deepEqual(parse([candidate(evidence)], current), []);
});

test('持续约定和设备事实可以保留，项目约定仍按项目隔离', () => {
  const preference = '以后都用中文和我交流。';
  assert.equal(parse([candidate(preference)], job([preference])).length, 1);
  const conditional = '如果没有特殊要求，以后都用中文回复。';
  assert.equal(parse([candidate(conditional)], job([conditional])).length, 1);
  const device = '我的 ATV 已经安装 RetroArch。';
  assert.equal(parse([candidate(device, { kind: 'resource' })], job([device])).length, 1);
  const rule = '这个项目今后统一使用 arm64 构建。';
  assert.deepEqual(parse([candidate(rule, { kind: 'decision' })], job([rule])), []);
  assert.equal(parse([candidate(rule, { kind: 'decision', scope: 'project' })], job([rule], 'project')).length, 1);
});

test('凭据文件与变量位置是事实引用，中文方位词不被误当作密码', () => {
  const evidence = '我的测试构建机凭据统一存放在 AGENTS.local.env 的 BUILD_PASSWORD 中。';
  assert.equal(redactMemorySecrets(evidence), evidence);
  assert.equal(parse([candidate(evidence, { kind: 'resource', text: '测试构建机凭据保存在 AGENTS.local.env 的 BUILD_PASSWORD 中。' })], job([evidence])).length, 1);
  assert.doesNotMatch(redactMemorySecrets('BUILD_PASSWORD synthetic-secret'), /synthetic-secret/);
});

test('连续输入按时序发送且预算有界，保留最近完整发言而不截断问句', () => {
  const texts = ['旧话题。'.repeat(1500), '这个按钮先改成红色。', '还是改回蓝色。', '以后所有项目都用中文回复。'];
  const current = job(texts, 'project');
  const bounded = buildMemoryCuratorInput(current.text, current.projectId, [], 6000, current.captureTurns);
  const content = JSON.parse(bounded.content);
  assert.deepEqual(content.turns.map((turn: any) => turn.text), texts.slice(1));
  assert.deepEqual(bounded.captureTurns?.map(turn => turn.source.eventId), ['event-1', 'event-2', 'event-3']);
  assert.ok(estimateMemoryTokens(JSON.stringify({ instructions: bounded.instructions,
    input: [{ role: 'user', content: bounded.content }] })) + 32 <= 6000);
});

test('单条超预算自动输入不截断成新的肯定事实', () => {
  const full = '如果服务器使用 192.0.2.10，' + '需要考虑很多环境因素。'.repeat(1000) + '可以吗？';
  const current = job([full]);
  const bounded = buildMemoryCuratorInput(current.text, null, [], 6000, current.captureTurns);
  assert.deepEqual(bounded.captureTurns, []);
  assert.equal(bounded.input, '');
  const corrected = job(['我的 ATV 已安装 RetroArch。', '前面说错了，ATV 没安装 RetroArch。' + '说明。'.repeat(2000)]);
  assert.deepEqual(buildMemoryCuratorInput(corrected.text, null, [], 6000, corrected.captureTurns).captureTurns, []);
});
