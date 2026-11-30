import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPiSessionBranch, selectPiBranchLeaf } from './pi-agent-session-branch.js';

test('Pi 分叉仅允许活动路径上工具配对完整的完成回复', () => {
  const entries = [
    { id: 'u', type: 'message', message: { role: 'user', content: 'x' } },
    { id: 'a', type: 'message', message: { role: 'assistant', stopReason: 'toolUse', content: [{ type: 'toolCall', id: 'tool' }] } },
    { id: 'r', type: 'message', message: { role: 'toolResult', toolCallId: 'tool' } },
    { id: 'done', type: 'message', message: { role: 'assistant', stopReason: 'stop', content: [] } },
    { id: 'meta', type: 'model_change' },
  ];
  assert.equal(selectPiBranchLeaf(entries), 'meta');
  assert.equal(selectPiBranchLeaf(entries, 'done'), 'done');
  for (const id of ['a', 'r', 'u', 'unknown']) assert.throws(() => selectPiBranchLeaf(entries, id));
  assert.throws(() => selectPiBranchLeaf(entries.filter(e => e.id !== 'r')));
  assert.throws(() => selectPiBranchLeaf([...entries, { id: 'u2', type: 'message', message: { role: 'user', content: 'unfinished' } }]));
});

test('真实SDK近4MiB分支保留原生结构、提交失败清理及2并发限制', { skip: !process.env.PI_AGENT_CONTRACT_ENTRY }, async t => {
  const sdk = await import(process.env.PI_AGENT_CONTRACT_ENTRY!);
  const root = await mkdtemp(path.join(os.tmpdir(), 'pi-branch-budget-'));
  try {
    const source = path.join(root, 'source.jsonl');
    const entries = [
      { type: 'session', version: 3, id: 'synthetic', cwd: root },
      { type: 'message', id: 'u', parentId: null, message: { role: 'user', content: 'x'.repeat(3_900_000), timestamp: 1 } },
      { type: 'message', id: 'a', parentId: 'u', message: { role: 'assistant', content: [], stopReason: 'stop', timestamp: 2 } },
    ];
    const original = entries.map(e => JSON.stringify(e)).join('\n') + '\n';
    await writeFile(source, original);
    const start = performance.now();
    const result = await createPiSessionBranch(sdk, source, path.join(root, 'first'), root);
    const branched = (await readFile(result.file, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
    assert.deepEqual(branched.slice(1), entries.slice(1));
    assert.equal(branched[0].parentSession, source);
    assert.equal(await readFile(source, 'utf8'), original);
    t.diagnostic(`3.9MB原生分支及逐entry校验 ${Math.round(performance.now() - start)}ms`);
    const failedTarget = path.join(root, 'failed');
    await assert.rejects(createPiSessionBranch(sdk, source, failedTarget, root, undefined, async () => { throw new Error('commit failed'); }), /commit failed/);
    await assert.rejects(readFile(path.join(failedTarget, 'snapshot.jsonl')));
    let release!: () => void; const gate = new Promise<void>(r => { release = r; });
    let entered = 0; let ready!: () => void; const both = new Promise<void>(r => { ready = r; });
    const commit = async () => { if (++entered === 2) ready(); await gate; };
    const pending = ['two', 'three'].map(name => createPiSessionBranch(sdk, source, path.join(root, name), root, undefined, commit));
    try {
      await both;
      await assert.rejects(createPiSessionBranch(sdk, source, path.join(root, 'four'), root), /正在处理中/);
    } finally { release(); await Promise.all(pending); }
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('Pi 分叉独占目标、失败清理且不修改源文件', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pi-branch-'));
  try {
    const source = path.join(root, 'source.jsonl');
    const target = path.join(root, 'target');
    const content = JSON.stringify({ type: 'session', version: 3, id: 's', cwd: root }) + '\n'
      + JSON.stringify({ type: 'message', id: 'a', parentId: null, message: { role: 'assistant', stopReason: 'stop', content: [] } }) + '\n';
    await writeFile(source, content);
    const sdk = { SessionManager: { open: () => ({ getBranch: () => [], createBranchedSession: () => undefined }) } } as any;
    await assert.rejects(createPiSessionBranch(sdk, source, target, root));
    await assert.rejects(readFile(path.join(target, 'snapshot.jsonl')));
    assert.equal(await readFile(source, 'utf8'), content);
    await mkdir(target); await writeFile(path.join(target, 'keep'), 'keep');
    await assert.rejects(createPiSessionBranch(sdk, source, target, root));
    assert.equal(await readFile(path.join(target, 'keep'), 'utf8'), 'keep');
    const large = path.join(root, 'large.jsonl');
    await writeFile(large, Buffer.alloc(4 * 1024 * 1024 + 1));
    await assert.rejects(createPiSessionBranch(sdk, large, path.join(root, 'large-target'), root), /过大/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
