import test from 'node:test';
import assert from 'node:assert/strict';
import { PiAgentEventAdapter, type PiAgentOutput } from './pi-agent-event-adapter.js';
import { buildSessionChanges } from './session-changes.js';
import { SessionChangeIndexStore } from './session-change-index.js';
import { buildSessionSummary } from './session-summary.js';
import { SessionCockpitStore } from './session-cockpit.js';
import type { RemoteSession } from './session.js';
import type { SessionTimelineEntry } from './session-history.js';
const session: RemoteSession = { id: 's', provider: 'pi-agent', title: 'Pi', workspacePath: '/synthetic',
  status: 'completed', command: 'pi', args: [], createdAt: '2026-10-28T00:00:00Z', lastUpdatedAt: '2026-10-28T00:01:00Z' };
const entry = (o: PiAgentOutput): SessionTimelineEntry => ({ message: { type: 'session-output', sessionId: 's',
  timestamp: '2026-10-28T00:00:01Z', payload: { sessionId: 's', stream: 'event', ...o } } });
const snapshot = (data: any) => entry({ eventType: 'pi-agent/toolSnapshot', chunk: '', jsonPayload: { turnId: 't', itemId: 'call', toolName: 'bash', ...data } });

test('Pi 单次编辑进入共享变更和本轮文件汇总，拒绝/原样写入不计变更', () => {
  const entries: SessionTimelineEntry[] = [];
  const a = new PiAgentEventAdapter('t', o => entries.push(entry(o)));
  a.handle({ type: 'tool_execution_start', toolName: 'edit', toolCallId: 'e', args: { path: 'src/a.ts' } });
  a.handle({ type: 'tool_execution_end', toolName: 'edit', toolCallId: 'e', result: { details: {
    patch: '--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+new\n' } } });
  entries.push(snapshot({ toolName: 'write', itemId: 'unchanged', path: 'same', status: 'completed', fileChanged: false }));
  entries.push(snapshot({ toolName: 'write', itemId: 'denied', path: 'denied', status: 'failed', fileChanged: true }));
  const changes = buildSessionChanges(entries);
  assert.equal(changes.changedFilesCount, 1); assert.equal(changes.insertions, 1); assert.equal(changes.deletions, 1);
  const index = new SessionChangeIndexStore(); for (const e of entries) index.record('s', e);
  assert.equal(index.turnFileCounts('s', ['t']).t, 1);
  assert.match(index.getDiff('s', 'src/a.ts')!, /-old\n\+new/);
  const summary = buildSessionSummary({ session, events: entries, approvals: [], inputRequests: [] });
  assert.equal(summary.changedFilesCount, 1); assert.ok(summary.progressItems.some(p => p.type === 'change'));
});

test('Pi bash 完成进入工具和测试概览，累计快照及重复终态只计一次', () => {
  const entries = [snapshot({ status: 'inProgress', command: 'npm test' }), snapshot({ status: 'inProgress', command: 'npm test', output: 'A' }),
    snapshot({ status: 'completed', command: 'npm test', output: 'AB', exitCode: 0 }), snapshot({ status: 'completed', command: 'npm test', output: 'AB', exitCode: 0 })];
  const summary = buildSessionSummary({ session, events: entries, approvals: [], inputRequests: [] });
  assert.equal(summary.latestCommand, 'npm test'); assert.equal(summary.latestTest, 'npm test');
  assert.equal(summary.progressItems.filter(p => p.type === 'command').length, 1);
  const store = new SessionCockpitStore(); for (const e of entries) store.record(session, e);
  const result = store.get('s')!;
  assert.equal(result.counts.tools, 1); assert.equal(result.verification.length, 1); assert.equal(result.verification[0].status, 'passed');
});

test('Pi 不同轮次同工具ID独立计数，失败重复不放大，未知退出码不伪装测试成功', () => {
  const store = new SessionCockpitStore();
  const entries = [snapshot({ status: 'failed', command: 'npm test', exitCode: 7 }), snapshot({ status: 'failed', command: 'npm test', exitCode: 7 }),
    snapshot({ turnId: 'second', status: 'completed', command: 'npm test' }), snapshot({ itemId: 'read', toolName: 'read', status: 'completed' })];
  for (const e of entries) store.record(session, e);
  const result = store.get('s')!;
  assert.equal(result.counts.tools, 3); assert.equal(result.counts.failures, 1);
  assert.equal(result.verification.length, 1); assert.equal(result.verification[0].status, 'failed');
  assert.ok(result.recentActivities.some(a => a.label === '命令已结束'));
});

test('Pi 大补丁全量计数，文件面板按归档内容分页，重启不丢引用且新操作不沿用旧补丁', async () => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { GatewayPersistence } = await import('./persistence.js');
  const { AgentContentStore } = await import('./agent-content-store.js');
  const { PiAgentDiffArchive } = await import('./pi-agent-diff-archive.js');
  const { SessionInsightService } = await import('./session-insight-service.js');
  const root = await mkdtemp(join(tmpdir(), 'pi-projection-'));
  const content = new AgentContentStore(join(root, 'content'));
  try {
    const entries: SessionTimelineEntry[] = [];
    const adapter = new PiAgentEventAdapter('t', o => entries.push(entry(o)));
    const patch = '--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1,1800 @@\n-old\n'
      + Array.from({ length: 1800 }, (_, i) => `+line${i}\n`).join('');
    adapter.handle({ type: 'tool_execution_start', toolName: 'write', toolCallId: 'large', args: { path: 'src/a.ts' } });
    const archive = new PiAgentDiffArchive(content, 's', 't');
    archive.handle({ type: 'tool_execution_end', toolName: 'write', toolCallId: 'large',
      result: { details: { patch, fileChangeKind: 'modified' } } }, saved => adapter.handle(saved));
    await archive.flush();
    const persistence = new GatewayPersistence(join(root, 'insights'));
    let reads = 0;
    const deps = { persistence, getSession: () => session, loadRecentEntries: () => entries, hasEarlierHistory: () => false,
      readDiffContent: async (id: string, ref: string) => { reads++; return content.readAllRetained(id, ref); } };
    const service = new SessionInsightService(deps);
    for (const e of entries) service.record('s', e);
    const changes = await service.getChangesSummary(session);
    assert.equal(changes.insertions, 1800); assert.equal(changes.deletions, 1); assert.equal(changes.hasLargeDiff, true);
    const page = await service.getDiffChunk(session, 'src/a.ts', 700, 300);
    assert.match(page!.diff, /line900/); assert.ok(page!.totalLines > 1800);
    await service.getDiffChunk(session, 'src/a.ts', 1000, 300); assert.equal(reads, 1);
    await service.flush();
    const restored = new SessionInsightService({ ...deps, loadRecentEntries: () => { throw new Error('不应扫描历史'); } });
    assert.equal(await restored.getDiff(session, 'src/a.ts'), patch);
    const missing = new SessionInsightService({ ...deps, readDiffContent: async () => ({ text: '+head\n+tail', totalBytes: 100000, omittedBytes: 99990 }) });
    await assert.rejects(missing.getDiff(session, 'src/a.ts'), /历史补丁不完整/);
    const small = '--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+latest\n';
    adapter.handle({ type: 'tool_execution_start', toolName: 'edit', toolCallId: 'small', args: { path: 'src/a.ts' } });
    adapter.handle({ type: 'tool_execution_end', toolName: 'edit', toolCallId: 'small', result: { details: { patch: small } } });
    restored.record('s', entries.at(-1)!);
    assert.equal(await restored.getDiff(session, 'src/a.ts'), small);
    const latest = await restored.getChangesSummary(session); assert.equal(latest.insertions, 1); assert.equal(latest.deletions, 1);
    await restored.flush(); await missing.flush();
  } finally { await content.close(); await rm(root, { recursive: true, force: true }); }
});
