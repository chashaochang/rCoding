import test from 'node:test';
import assert from 'node:assert/strict';
import { ClaudeSessionProjection, type ClaudeToolSnapshot } from './claude-code-session-projection.js';
import { CLAUDE_DIFF_TEXT_LIMIT } from './claude-code-file-diff.js';
import { buildSessionChanges, buildSessionFileDiffChunk } from './session-changes.js';
import { SessionChangeIndexStore } from './session-change-index.js';
import { SessionCockpitStore } from './session-cockpit.js';
import { buildSessionSummary } from './session-summary.js';
import type { SessionTimelineEntry } from './session-history.js';
import type { RemoteSession } from './session.js';

const session: RemoteSession = { id: 's', provider: 'claude-code', title: 'Claude', workspacePath: '/synthetic',
  status: 'completed', command: 'claude', args: [], createdAt: '2026-10-28T00:00:00Z', lastUpdatedAt: '2026-10-28T00:01:00Z' };
const call = (id = 'e', name = 'Edit', input: unknown = { file_path: 'src/a.ts' }, parent?: string) => ({ type: 'assistant', parent_tool_use_id: parent,
  message: { content: [{ type: 'tool_use', id, name, input }] } });
const result = (id: string, data?: unknown, is_error = false, parent?: string) => ({ type: 'user', parent_tool_use_id: parent,
  message: { content: [{ type: 'tool_result', tool_use_id: id, is_error, content: 'done' }] }, tool_use_result: data });
const patch = (lines = ['-old', '+new']) => ({ structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines }] });
const entry = (snapshot: ClaudeToolSnapshot): SessionTimelineEntry => ({ message: { type: 'session-output', sessionId: 's', timestamp: '2026-10-28T00:00:01Z',
  payload: { sessionId: 's', stream: 'event', eventType: 'claude-code/toolSnapshot', chunk: '', jsonPayload: snapshot } } });

function operation(p: ClaudeSessionProjection, id: string, name: string, data: unknown, turn = 't', parent?: string) {
  assert.deepEqual(p.consume(call(id, name, { file_path: 'src/a.ts', command: 'npm test' }, parent), turn), []);
  return p.consume(result(id, data, false, parent), turn)[0]!;
}

test('Claude 成功 Edit 投影文件头、差异、轮次统计及摘要，重复终态不重复', () => {
  const p = new ClaudeSessionProjection();
  const snapshot = operation(p, 'e', 'Edit', patch());
  assert.equal(snapshot.fileChanged, true);
  assert.equal(snapshot.diff, '--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,1 +1,1 @@\n-old\n+new\n');
  assert.deepEqual(p.consume(result('e', patch()), 't'), []);
  const events = [entry(snapshot), entry(snapshot)];
  assert.equal(buildSessionChanges(events).changedFilesCount, 1);
  const index = new SessionChangeIndexStore(); for (const e of events) index.record('s', e);
  assert.equal(index.turnFileCounts('s', ['t']).t, 1);
  assert.equal(index.getDiff('s', 'src/a.ts'), snapshot.diff);
  const summary = buildSessionSummary({ session, events, approvals: [], inputRequests: [] });
  assert.equal(summary.insertions, 1); assert.equal(summary.progressItems.length, 1);
});

test('Claude 失败、staged、空补丁与原样 Write 不计变更', () => {
  const p = new ClaudeSessionProjection();
  p.consume(call('failure'), 't');
  const snapshots = [p.consume(result('failure', patch(), true), 't')[0]!,
    operation(p, 'staged', 'Edit', { ...patch(), staged: true }),
    operation(p, 'empty', 'Edit', { structuredPatch: [] }),
    operation(p, 'same', 'Write', { type: 'update', originalFile: 'same', content: 'same' })];
  assert.equal(buildSessionChanges(snapshots.map(entry)).changedFilesCount, 0);
});

test('Claude Write null旧文件不等同新增，补丁证据优先、无证据不编造diff', () => {
  const p = new ClaudeSessionProjection();
  const modified = operation(p, 'm', 'Write', { ...patch(), originalFile: null, content: 'new' });
  assert.equal(modified.fileChangeKind, 'modified');
  const unknown = operation(p, 'u', 'Write', { originalFile: null, content: 'new' });
  assert.notEqual(unknown.fileChanged, true);
  const created = operation(p, 'c', 'Write', { type: 'create', originalFile: null, content: 'new\n' });
  assert.equal(created.fileChangeKind, 'created'); assert.match(created.diff!, /^--- \/dev\/null/);
  const git = operation(p, 'g', 'Write', { type: 'create', originalFile: null,
    gitDiff: { patch: '--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+new' } });
  assert.equal(git.fileChangeKind, 'modified');
});

test('Claude 命令已知退出码分类，未知退出码不生成测试通过，子工具与轮次隔离', () => {
  const p = new ClaudeSessionProjection();
  const snapshots = [operation(p, 'b', 'Bash', { exitCode: 0 }), operation(p, 'b', 'Bash', { exitCode: 7 }, 't', 'child'),
    operation(p, 'b', 'Bash', { stdout: 'PASS' }, 'second'), operation(p, 'r', 'Read', {})];
  const cockpit = new SessionCockpitStore(); for (const s of [...snapshots, ...snapshots]) cockpit.record(session, entry(s));
  const view = cockpit.get('s')!;
  assert.equal(view.counts.tools, 4); assert.equal(view.counts.failures, 1);
  assert.equal(view.verification.length, 2);
  assert.deepEqual(new Set(view.verification.map(v => v.status)), new Set(['passed', 'failed']));
  assert.ok(view.recentActivities.some(a => a.label === '命令已结束'));
  assert.deepEqual(p.consume(result('b', { exitCode: 0 }), 'other'), []);
  p.reset(); assert.deepEqual(p.consume(result('r', {}), 't'), []);
});

test('Claude 多个并行结果不能共享一份tool_use_result，缺失调用不跨轮归因', () => {
  const p = new ClaudeSessionProjection(); p.consume(call('a'), 't'); p.consume(call('b'), 't');
  const snapshots = p.consume({ type: 'user', message: { content: [result('a').message.content[0], result('b').message.content[0]] }, tool_use_result: patch() }, 't');
  assert.equal(snapshots.length, 2); assert.ok(snapshots.every(s => !s.fileChanged));
  p.consume(call('a'), 'second'); assert.deepEqual(p.consume(result('a', patch()), 'third'), []);
});

test('Claude 大diff固定文本预算、完整行数统计与截断语义，后续零删除不沿用旧计数', () => {
  const p = new ClaudeSessionProjection();
  const large = operation(p, 'large', 'Edit', patch(['-old', ...Array.from({ length: 8000 }, (_, i) => `+line ${i}`)]));
  assert.equal(large.insertions, 8000); assert.equal(large.diffTruncated, true);
  assert.ok(large.diff!.length <= CLAUDE_DIFF_TEXT_LIMIT);
  const e = entry(large); assert.equal(buildSessionChanges([e]).hasLargeDiff, true);
  assert.equal(buildSessionFileDiffChunk([e], 'src/a.ts', 100000)?.truncated, true);
  const latest = entry(operation(p, 'latest', 'Edit', patch(['+added'])));
  const index = new SessionChangeIndexStore(); index.record('s', e); index.record('s', latest); index.record('s', e);
  assert.equal(index.getSummary('s').deletions, 0);
  assert.equal(buildSessionChanges([e, latest, e]).deletions, 0);
  assert.match(buildSessionFileDiffChunk([e, latest, e], 'src/a.ts')!.diff, /\+added/);
});

test('Claude 结构化hunk正文以三个加减号起始仍计数，新增空文件可识别', () => {
  const p = new ClaudeSessionProjection();
  const s = operation(p, 'markers', 'Edit', patch(['---value', '+++value']));
  assert.equal(s.insertions, 1); assert.equal(s.deletions, 1);
  assert.equal(operation(p, 'empty-file', 'Write', { type: 'create', content: '' }).fileChanged, true);
  const multiple = operation(p, 'multiple', 'Write', { gitDiff: { patch: 'diff --git a/x b/x\n--- a/x\n+++ b/x\n+one\ndiff --git a/y b/y\n--- a/y\n+++ b/y\n+two' } });
  assert.notEqual(multiple.fileChanged, true);
});

test('Claude 多结果block独立结构化数据正确归属，失败结果不能产生变更', () => {
  const p = new ClaudeSessionProjection(); p.consume(call('a'), 't'); p.consume(call('b'), 't');
  const snapshots = p.consume({ type: 'user', message: { content: [
    { ...result('a').message.content[0], tool_use_result: patch(['+one']) },
    { ...result('b').message.content[0], is_error: true, tool_use_result: patch(['+two']) },
  ] } }, 't');
  assert.equal(snapshots[0]!.insertions, 1); assert.equal(snapshots[1]!.status, 'failed');
  assert.equal(buildSessionChanges(snapshots.map(entry)).changedFilesCount, 1);
});

test('Claude 截断diff进入索引后不可作为完整可撤销补丁读取', async () => {
  const { SessionInsightService } = await import('./session-insight-service.js');
  const { GatewayPersistence } = await import('./persistence.js');
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os'); const { join } = await import('node:path');
  const root = await mkdtemp(join(tmpdir(), 'claude-projection-'));
  const p = new ClaudeSessionProjection();
  const e = entry(operation(p, 'large', 'Edit', patch(['+' + 'a'.repeat(CLAUDE_DIFF_TEXT_LIMIT)])));
  const service = new SessionInsightService({ persistence: new GatewayPersistence(root), getSession: () => session,
    loadRecentEntries: () => [e], hasEarlierHistory: () => false });
  try {
    service.record('s', e);
    await assert.rejects(service.getDiff(session, 'src/a.ts'), /历史补丁仅保留预览/);
    await service.flush();
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('Claude Bash后台启动回执不提前统计完成，重复回执不结算工具', () => {
  const p = new ClaudeSessionProjection();
  p.consume(call('background', 'Bash', { command: 'npm test', run_in_background: true }), 't');
  const started = result('background', { backgroundTaskId: 'task-1', exitCode: 0 });
  assert.deepEqual(p.consume(started, 't'), []);
  assert.deepEqual(p.consume(started, 't'), []);
  const [finished] = p.consume(result('background', { exitCode: 7 }, true), 't');
  assert.equal(finished!.status, 'failed'); assert.equal(finished!.exitCode, 7);
  const cockpit = new SessionCockpitStore(); cockpit.record(session, entry(finished!));
  assert.equal(cockpit.get('s')!.counts.tools, 1);
  assert.equal(cockpit.get('s')!.verification[0]!.status, 'failed');
});

test('Claude Bash后台最终通知按task_id关联且不伪造退出码，重复通知与跨轮无效', () => {
  const p = new ClaudeSessionProjection();
  p.consume(call('b', 'Bash', { command: 'npm test' }, 'child'), 't');
  assert.deepEqual(p.consume(result('b', { backgroundTaskId: 'task-b' }, false, 'child'), 't'), []);
  const notification = { type: 'system', subtype: 'task_notification', task_id: 'task-b', tool_use_id: 'b', status: 'failed' };
  assert.deepEqual(p.consume(notification, 'other'), []);
  assert.deepEqual(p.consume({ ...notification, tool_use_id: 'wrong' }, 't'), []);
  const [failed] = p.consume(notification, 't');
  assert.equal(failed!.status, 'failed'); assert.equal(failed!.exitCode, undefined);
  assert.deepEqual(p.consume(notification, 't'), []);
  const cockpit = new SessionCockpitStore(); cockpit.record(session, entry(failed!));
  assert.equal(cockpit.get('s')!.counts.failures, 1); assert.equal(cockpit.get('s')!.verification.length, 0);
  p.consume(call('completed', 'Bash', { command: 'npm test' }), 't');
  p.consume(result('completed', { backgroundTaskId: 'task-c' }), 't');
  const [completed] = p.consume({ ...notification, task_id: 'task-c', tool_use_id: 'completed', status: 'completed' }, 't');
  assert.equal(completed!.status, 'completed'); assert.equal(completed!.exitCode, undefined);
  cockpit.record(session, entry(completed!)); assert.equal(cockpit.get('s')!.verification.length, 0);
  p.consume(call('stopped', 'Bash', { command: 'npm test' }), 't');
  p.consume(result('stopped', { backgroundTaskId: 'task-s' }), 't');
  assert.equal(p.consume({ ...notification, task_id: 'task-s', tool_use_id: 'stopped', status: 'stopped' }, 't')[0]!.status, 'cancelled');
});

test('Claude 缓存达到上限后不增长且不接受孤立结果', () => {
  const p = new ClaudeSessionProjection();
  for (let i = 0; i < 4200; i++) p.consume(call(String(i)), 't');
  assert.deepEqual(p.consume(result('4199', patch()), 't'), []);
  assert.equal(p.consume(result('0', patch()), 't').length, 1);
  for (let i = 0; i < 33; i++) p.consume(call('next'), `turn${i}`);
  assert.deepEqual(p.consume(result('1', patch()), 't'), []);
});
