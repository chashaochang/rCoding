import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { AgentContentStore } from './agent-content-store.js';
import { PiAgentDiffArchive } from './pi-agent-diff-archive.js';

test('Pi 历史补丁按操作隔离、落盘后发引用、重启分页及跨会话拒绝', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pi-diff-archive-'));
  const store = new AgentContentStore(root);
  try {
    const archive = new PiAgentDiffArchive(store, 's', 'turn');
    const patch = '--- a/x\n+++ b/x\n@@ -0,0 +1,900 @@\n' + '+中文🙂\n'.repeat(900);
    const event = { type: 'tool_execution_end', toolName: 'edit', toolCallId: 'one', result: { details: { patch } } };
    const outputs: any[] = [];
    archive.handle(event, e => outputs.push(e));
    await archive.flush();
    const ref = outputs[0].result.details.diffContent.contentRef;
    archive.handle({ ...event, toolCallId: 'two', result: { details: { patch: patch.replace(/中文/g, '后来') } } }, e => outputs.push(e));
    await archive.flush();
    assert.notEqual(outputs[1].result.details.diffContent.contentRef, ref);
    assert.equal(event.result.details.hasOwnProperty('diffContent'), false);
    await store.close();
    const restarted = new AgentContentStore(root);
    let text = '', offset = 0;
    do {
      const page = await restarted.read('s', ref, offset, 101);
      assert.equal(page.omittedBytes, 0);
      text += page.text;
      if (page.nextOffset === undefined) break;
      offset = page.nextOffset;
    } while (true);
    assert.equal(text, patch);
    await assert.rejects(restarted.read('other', ref), /not_found/);
    await restarted.close();
  } finally { await store.close(); await rm(root, { recursive: true, force: true }); }
});

test('失败/超限/存储不可用不能虚构完整补丁引用', async () => {
  const patch = '+x\n'.repeat(900);
  let captures = 0;
  const broken = { capture() { captures++; throw new Error('disk full'); } } as unknown as AgentContentStore;
  const outputs: any[] = [];
  const archive = new PiAgentDiffArchive(broken, 's', 't');
  const event = { type: 'tool_execution_end', toolName: 'write', toolCallId: 'x', result: { details: { patch } } };
  archive.handle({ ...event, isError: true }, e => outputs.push(e));
  archive.handle({ ...event, result: { details: { patch: 'x'.repeat(4 * 1024 * 1024 + 1) } } }, e => outputs.push(e));
  assert.equal(captures, 0);
  archive.handle(event, e => outputs.push(e));
  await archive.flush();
  assert.equal(captures, 1);
  assert.equal(outputs.length, 3);
  assert.ok(outputs.every(e => !e.result.details.diffContent));
});

test('Pi 补丁并发超过8个时降级预览，不无限堆积待落盘任务', async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let captures = 0;
  const store = { capture() { captures++; return { contentRefs: { text: { contentRef: 'ref' } } }; },
    flush: () => gate } as unknown as AgentContentStore;
  const outputs: any[] = [];
  const archive = new PiAgentDiffArchive(store, 's', 't');
  for (let i = 0; i < 9; i++) archive.handle({ type: 'tool_execution_end', toolName: 'edit', toolCallId: String(i),
    result: { details: { patch: '+x\n'.repeat(900) } } }, e => outputs.push(e));
  assert.equal(captures, 8);
  assert.equal(outputs.length, 1);
  assert.equal(outputs[0].result.details.diffContent, undefined);
  release(); await archive.flush();
  assert.equal(outputs.length, 9);
});

test('Pi 4MiB 合成补丁有界落盘且单页不超过256KiB', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pi-diff-budget-'));
  const store = new AgentContentStore(root);
  try {
    const archive = new PiAgentDiffArchive(store, 's', 't');
    const patch = '+x'.repeat(2 * 1024 * 1024);
    const outputs: any[] = [];
    const started = performance.now();
    archive.handle({ type: 'tool_execution_end', toolName: 'edit', toolCallId: 'max',
      result: { details: { patch } } }, e => outputs.push(e));
    await archive.flush();
    const page = await store.read('s', outputs[0].result.details.diffContent.contentRef, 0, 1024 * 1024);
    assert.equal(page.totalBytes, 4 * 1024 * 1024);
    assert.ok(Buffer.byteLength(page.text) <= 256 * 1024);
    assert.equal(page.omittedBytes, 0);
    t.diagnostic(`4MiB采集、落盘及首分页合计 ${Math.round(performance.now() - started)}ms`);
  } finally { await store.close(); await rm(root, { recursive: true, force: true }); }
});

test('Pi 补丁容量回收后显式标记缺失，不把头尾拼接冒充完整补丁', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pi-diff-retention-'));
  const store = new AgentContentStore(root, { sessionMaxBytes: 100, compressedObjectBytes: 32 });
  try {
    const outputs: any[] = [];
    const archive = new PiAgentDiffArchive(store, 's', 't');
    archive.handle({ type: 'tool_execution_end', toolName: 'edit', toolCallId: 'one',
      result: { details: { patch: '+中文\n'.repeat(900) } } }, e => outputs.push(e));
    await archive.flush();
    const content = await store.read('s', outputs[0].result.details.diffContent.contentRef);
    assert.ok(content.omittedBytes > 0);
    assert.ok(content.omittedRange);
  } finally { await store.close(); await rm(root, { recursive: true, force: true }); }
});
