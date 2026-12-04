import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { TurnFileUndoService } from '../dist/turn-file-undo-service.js';
import { TurnFileUndoStore } from '../dist/turn-file-undo-store.js';
import { UndoWorkspaceAccess } from '../dist/turn-file-undo-files.js';

// 只修改 mkdtemp 创建的独立工作区；不连接用户 Agent 或运行中的 Gateway。
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'rcoding-undo-benchmark-'));
const reports = [];
try {
  for (const sample of [{ files: 1, bytes: 8192 }, { files: 128, bytes: 8192 }, { files: 1, bytes: 10 * 1024 * 1024 }]) {
    const label = `${sample.files}x${sample.bytes}`;
    const work = path.join(root, label);
    await fs.mkdir(work);
    const after = (index) => 'new\n' + String(index).padStart(4, '0') + 'x'.repeat(sample.bytes - 8);
    let diff = '';
    for (let i = 0; i < sample.files; i++) {
      const name = `file-${i}.txt`;
      await fs.writeFile(path.join(work, name), after(i));
      diff += `diff --git a/${name} b/${name}\n--- a/${name}\n+++ b/${name}\n@@ -1 +1 @@\n-old\n+new\n`;
    }
    const session = { id: label, provider: 'codex', workspacePath: work, status: 'completed' };
    const sessions = [session, ...Array.from({ length: 9999 }, (_, i) => ({ ...session, id: `idle-${i}` }))];
    const store = new TurnFileUndoStore(path.join(root, `store-${label}`));
    const access = new UndoWorkspaceAccess([root], store.root);
    const read = access.read.bind(access);
    let reads = 0;
    access.read = async (...args) => { reads++; return read(...args); };
    const service = new TurnFileUndoService({ store, access, getSession: (id) => id === label ? session : undefined, listSessions: () => sessions.slice() });
    await store.flush();
    const idleStart = performance.now();
    for (let i = 0; i < 10000; i++) service.observe(session, 'item/agentMessage/delta', { turnId: 't1', delta: 'text' });
    const ordinaryEventsMs = performance.now() - idleStart;
    assert.equal(reads, 0);
    const captureStart = performance.now();
    service.observe(session, 'turn/started', { turn: { id: 't1' } });
    service.observe(session, 'turn/diff/updated', { turnId: 't1', diff });
    service.observe(session, 'turn/completed', { turn: { id: 't1' } });
    await service.flush();
    const captureMs = performance.now() - captureStart, captureReads = reads;
    const previewStart = performance.now();
    let preview = await service.preview(label, 't1');
    const previewMs = performance.now() - previewStart;
    assert.equal(preview.action, 'undo', JSON.stringify(preview));
    const undoStart = performance.now();
    preview = await service.execute({ sessionId: label, turnId: 't1', action: 'undo', token: preview.token, requestId: 'benchmark-undo-0001' });
    const undoMs = performance.now() - undoStart;
    assert.equal((await fs.readFile(path.join(work, 'file-0.txt'), 'utf8')).slice(0, 4), 'old\n');
    const redoStart = performance.now();
    await service.execute({ sessionId: label, turnId: 't1', action: 'redo', token: preview.token, requestId: 'benchmark-redo-0001' });
    const redoMs = performance.now() - redoStart;
    assert.equal(await fs.readFile(path.join(work, 'file-0.txt'), 'utf8'), after(0));
    const index = JSON.parse(await fs.readFile(path.join(store.root, 'index.json'), 'utf8'));
    reports.push({ ...sample, inactiveSessionCount: sessions.length, ordinaryEventCount: 10000, ordinaryEventsMs, ordinaryFileReads: 0,
      captureMs, captureReads, previewMs, undoMs, redoMs, storedBytes: Object.values(index).reduce((sum, entry) => sum + entry.bytes, 0), rssBytes: process.memoryUsage().rss });
    await service.flush();
  }
  console.log(JSON.stringify({ mode: 'isolated-temp-workspace', node: process.version, platform: process.platform, reports }, null, 2));
} finally { await fs.rm(root, { recursive: true, force: true }); }
