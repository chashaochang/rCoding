import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { preparePiInputContext } from './pi-agent-input-context.js';
import type { SessionAttachment } from './session.js';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4AWP4DwQACfsD/c8LaHIAAAAASUVORK5CYII=', 'base64');

test('Pi 引用近1Mi字符有界准备且不因元数据伪造放宽限制', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pi-context-budget-'));
  try {
    const text = '中'.repeat(340_000);
    await writeFile(path.join(root, 'r.txt'), text);
    const started = performance.now();
    const prepared = await preparePiInputContext({ sessionId: 's', workspacePath: root, prompt: 'test',
      workspaceFileRefs: [{ name: 'r', path: 'r.txt', size: 0, modifiedAt: '' }] });
    assert.ok(prepared.prompt.includes(text));
    t.diagnostic(`1,020,000字节引用校验读取与编码预算检查 ${Math.round(performance.now() - started)}ms`);
    await assert.rejects(preparePiInputContext({ sessionId: 's', workspacePath: root, prompt: '', maxPromptChars: 65_536,
      workspaceFileRefs: [{ name: 'r', path: 'r.txt', size: 0, modifiedAt: '' }] }), /过长/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('Pi 输入上下文读取可信图片/文本引用，普通附件仅传路径', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pi-input-'));
  try {
    const relativePath = '.rcodex/attachments/s/image.png';
    await mkdir(path.join(root, '.rcodex/attachments/s'), { recursive: true });
    await writeFile(path.join(root, relativePath), png);
    await writeFile(path.join(root, 'ref.txt'), 'SYNTHETIC_REFERENCE');
    const image: SessionAttachment = { id: 'a', kind: 'image', originalName: 'image.png', mimeType: 'image/png', size: png.length, relativePath, absolutePath: path.join(root, relativePath) };
    const base = { sessionId: 's', workspacePath: root, prompt: 'test', attachments: [image], model: { input: ['text', 'image'] } };
    const prepared = await preparePiInputContext({ ...base, workspaceFileRefs: [{ name: 'ref', path: 'ref.txt', size: 0, modifiedAt: '' }] });
    assert.equal(prepared.images[0]?.data, png.toString('base64'));
    assert.match(prepared.prompt, /SYNTHETIC_REFERENCE/);
    const plain = await preparePiInputContext({ ...base, attachments: [{ ...image, kind: 'file' }] });
    assert.equal(plain.images.length, 0); assert.match(plain.prompt, /image.png/);
    await assert.rejects(preparePiInputContext({ ...base, model: { input: ['text'] } }), /不支持图片/);
    await assert.rejects(preparePiInputContext({ ...base, sessionId: 'other' }), /附件/);
    await assert.rejects(preparePiInputContext({ ...base, attachments: [{ ...image, size: 0 }] }), /附件/);
    await assert.rejects(preparePiInputContext({ ...base, workspaceFileRefs: [{ name: '', path: '../escape', size: 0, modifiedAt: '' }] }), /路径/);
    await symlink(root, path.join(root, 'alias'));
    await assert.rejects(preparePiInputContext({ ...base, workspaceFileRefs: [{ name: '', path: 'alias/ref.txt', size: 0, modifiedAt: '' }] }), /路径/);
    await writeFile(path.join(root, relativePath), Buffer.alloc(2 * 1024 * 1024 + 1));
    await assert.rejects(preparePiInputContext({ ...base, attachments: [{ ...image, size: 2 * 1024 * 1024 + 1 }] }), /图片.*过大/);
    await writeFile(path.join(root, 'ref.txt'), Buffer.from([255, 0]));
    await assert.rejects(preparePiInputContext({ ...base, attachments: [], workspaceFileRefs: [{ name: '', path: 'ref.txt', size: 0, modifiedAt: '' }] }), /文本/);
    // 超限用例已改写附件；解码用例恢复有效大小，避免被前置大小校验截获。
    await writeFile(image.absolutePath, png);
    await assert.rejects(preparePiInputContext({ ...base, normalizeImage: async () => null }), /无法解码/);
    const oversizedCanvas = Buffer.from(png); oversizedCanvas.writeUInt32BE(20_000_000, 16);
    await writeFile(image.absolutePath, oversizedCanvas);
    await assert.rejects(preparePiInputContext(base), /尺寸过大/);
    await writeFile(image.absolutePath, png);
    await writeFile(path.join(root, 'ref.txt'), 'x'.repeat(1_048_577));
    await assert.rejects(preparePiInputContext({ ...base, workspaceFileRefs: [{ name: '', path: 'ref.txt', size: 0, modifiedAt: '' }] }), /过大/);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let entered = 0;
    let ready!: () => void;
    const allReady = new Promise<void>(resolve => { ready = resolve; });
    const controller = new AbortController();
    const pending = Array.from({ length: 4 }, () => preparePiInputContext({ ...base, signal: controller.signal,
      normalizeImage: async () => { if (++entered === 4) ready(); await gate; return { data: png.toString('base64'), mimeType: 'image/png' }; } }));
    const settled = Promise.allSettled(pending);
    await allReady;
    await assert.rejects(preparePiInputContext(base), /正在处理中/);
    controller.abort(); release();
    assert.ok((await settled).every(result => result.status === 'rejected'));
    assert.equal((await preparePiInputContext(base)).images.length, 1);
    const signal = AbortSignal.abort();
    await assert.rejects(preparePiInputContext({ ...base, signal }));
  } finally { await rm(root, { recursive: true, force: true }); }
});
