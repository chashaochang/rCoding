import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { AgentContentStore } from './agent-content-store.js';
import { PiAgentContentArchive } from './pi-agent-content-archive.js';
import { PiAgentEventAdapter, type PiAgentOutput } from './pi-agent-event-adapter.js';

test('Pi 回复/思考/工具/压缩长内容落盘后发引用，重启分页还原且跨会话拒绝', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pi-content-'));
  const store = new AgentContentStore(root);
  try {
    const outputs: PiAgentOutput[] = [];
    const archive = new PiAgentContentArchive(store, 's', 't', o => outputs.push(o));
    const adapter = new PiAgentEventAdapter('t', (o, source) => archive.handle(o, source));
    const full = '中文🙂\n'.repeat(18000);
    adapter.handle({ type: 'message_start', message: { role: 'assistant' } });
    adapter.handle({ type: 'message_end', message: { role: 'assistant', stopReason: 'stop', content: [
      { type: 'text', text: full }, { type: 'thinking', thinking: full }, { type: 'image', data: 'secret-base64' }] } });
    adapter.handle({ type: 'tool_execution_start', toolCallId: 'read', toolName: 'read' });
    adapter.handle({ type: 'tool_execution_end', toolCallId: 'read', toolName: 'read', result: { content: [{ type: 'text', text: full }] } });
    adapter.handle({ type: 'compaction_start', reason: 'manual' });
    adapter.handle({ type: 'compaction_end', reason: 'manual', result: { summary: full, tokensBefore: 123456 } });
    assert.ok(!JSON.stringify(outputs).includes('Content"'));
    await archive.flush();
    const refs = outputs.flatMap(o => {
      const d = o.jsonPayload as any; return [d?.textContent, d?.outputContent, d?.item?.textContent, d?.item?.summaryContent].filter(Boolean);
    });
    assert.equal(refs.length, 4);
    assert.equal(new Set(refs.map(ref => ref.contentRef)).size, 4);
    assert.ok(!JSON.stringify(outputs).includes('secret-base64'));
    await store.close();
    const restarted = new AgentContentStore(root);
    try {
      for (const ref of refs) {
        let text = '', offset = 0;
        while (true) {
          const page = await restarted.read('s', ref.contentRef, offset, 256 * 1024);
          assert.equal(page.omittedBytes, 0); text += page.text;
          if (page.nextOffset === undefined) break;
          offset = page.nextOffset;
        }
        assert.ok(text === full, '分页原文必须完整且不破坏 UTF-8');
      }
      await assert.rejects(restarted.read('other', refs[0].contentRef), /not_found/);
    } finally { await restarted.close(); }
  } finally { await store.close(); await rm(root, { recursive: true, force: true }); }
});

test('Pi 归档失败、4MiB超限、8并发上限明确降级且不改变成功状态', async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let captures = 0;
  const store = { capture() { captures++; return { contentRefs: { text: { contentRef: 'ref' } } }; }, flush: () => gate } as unknown as AgentContentStore;
  const outputs: PiAgentOutput[] = [];
  const archive = new PiAgentContentArchive(store, 's', 't', o => outputs.push(o));
  const output = { eventType: 'pi-agent/toolSnapshot', chunk: '', jsonPayload: { output: 'preview', outputTruncated: true, status: 'completed' } };
  for (let i = 0; i < 9; i++) archive.handle(output, { itemId: String(i), field: 'output', target: 'payload', text: 'x'.repeat(60000) });
  assert.equal(captures, 8); assert.equal(outputs.length, 1);
  archive.handle(output, { itemId: 'huge', field: 'output', target: 'payload', text: '中'.repeat(2 * 1024 * 1024) });
  assert.equal(captures, 8);
  release(); await archive.flush(); assert.equal(outputs.length, 10);
  const broken = { capture() { throw new Error('disk full'); } } as unknown as AgentContentStore;
  const failed = new PiAgentContentArchive(broken, 's', 't', o => outputs.push(o));
  failed.handle(output, { itemId: 'failed', field: 'output', target: 'payload', text: 'x'.repeat(60000) });
  await failed.flush();
  assert.equal(outputs.at(-1)?.jsonPayload?.status, 'completed');
  assert.equal(outputs.at(-1)?.jsonPayload?.outputContent, undefined);
  assert.equal(outputs.at(-1)?.jsonPayload?.outputTruncated, true);
});

test('Pi 4MiB 正文采集落盘与首分页有界，容量回收显式报告缺失', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pi-content-budget-'));
  const store = new AgentContentStore(root);
  try {
    const outputs: PiAgentOutput[] = [];
    const archive = new PiAgentContentArchive(store, 's', 't', o => outputs.push(o));
    const started = performance.now();
    archive.handle({ eventType: 'item/completed', chunk: '', jsonPayload: { item: { text: 'preview' } } },
      { itemId: 'max', field: 'text', target: 'item', text: 'x'.repeat(4 * 1024 * 1024) });
    await archive.flush();
    const ref = (outputs[0].jsonPayload!.item as any).textContent.contentRef;
    const page = await store.read('s', ref, 0, 1024 * 1024);
    assert.equal(page.totalBytes, 4 * 1024 * 1024);
    assert.ok(Buffer.byteLength(page.text) <= 256 * 1024); assert.equal(page.omittedBytes, 0);
    t.diagnostic(`4MiB正文采集、落盘及首分页 ${Math.round(performance.now() - started)}ms`);
    const small = new AgentContentStore(path.join(root, 'small'), { sessionMaxBytes: 100, compressedObjectBytes: 32 });
    try {
      const collected: PiAgentOutput[] = [];
      const recycled = new PiAgentContentArchive(small, 's', 't', o => collected.push(o));
      recycled.handle({ eventType: 'x', chunk: '', jsonPayload: {} }, { itemId: 'x', field: 'summary', target: 'payload', text: '中'.repeat(4000) });
      await recycled.flush();
      const missing = await small.read('s', (collected[0].jsonPayload!.summaryContent as any).contentRef);
      assert.ok(missing.omittedBytes > 0); assert.ok(missing.omittedRange);
    } finally { await small.close(); }
  } finally { await store.close(); await rm(root, { recursive: true, force: true }); }
});
