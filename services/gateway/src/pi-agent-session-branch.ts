import { constants } from 'node:fs';
import { chmod, lstat, mkdir, open, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { PiAgentSdkModule } from './pi-agent-sdk-installer.js';
import { validatePiHistory } from './pi-agent-history-validation.js';

export const PI_BRANCH_MAX_BYTES = 4 * 1024 * 1024;
let branching = 0;
interface Entry { id: string; type: string; message?: { role: string; stopReason?: string; content?: unknown; toolCallId?: string } }
interface BranchManager {
  getBranch(): Entry[];
  createBranchedSession(leaf: string): string | undefined;
}

/** 节点必须来自SDK活动路径；不在工具调用/结果中间切断，不按展示正文匹配。 */
export function selectPiBranchLeaf(entries: Entry[], requested?: string): string {
  if (!entries.length || entries.length > 100_000 || (requested !== undefined && (!requested || requested.length > 256))) {
    throw new Error('PI 分支节点不可用');
  }
  const pending = new Set<string>();
  let completed = false;
  for (const entry of entries) {
    const message = entry.type === 'message' ? entry.message : undefined;
    if (message?.role === 'user') completed = false;
    if (message?.role === 'assistant') {
      const blocks = Array.isArray(message.content) ? message.content : [];
      for (const block of blocks) if (block?.type === 'toolCall' && typeof block.id === 'string') pending.add(block.id);
      completed = message.stopReason === 'stop' && pending.size === 0;
    }
    if (message?.role === 'toolResult') pending.delete(message.toolCallId ?? '');
    if (entry.id === requested) {
      if (!completed || pending.size || message?.role !== 'assistant') throw new Error('PI 这条回复尚未完整结束');
      return entry.id;
    }
  }
  if (requested) throw new Error('PI 分支节点不在活动历史中');
  if (!completed || pending.size) throw new Error('PI 请等待完整回复后再分支');
  return entries.at(-1)!.id;
}

/** SDK只操作独占目标目录中的快照；任何异常只清理本次创建的目录，不触碰源会话。 */
export async function createPiSessionBranch(sdk: PiAgentSdkModule, source: string, target: string, cwd: string,
  requested?: string, commit?: (file: string) => Promise<void>): Promise<{ file: string; entryId: string }> {
  if (branching >= 2) throw new Error('PI 历史分支正在处理中，请稍后重试');
  branching++;
  let created = false;
  try {
    const before = await lstat(source);
    if (!before.isFile() || before.isSymbolicLink()) throw new Error('PI 分支历史不可读取');
    if (before.size > PI_BRANCH_MAX_BYTES) throw new Error('PI 分支历史过大，当前最多支持4MiB');
    const handle = await open(source, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    let bytes: Buffer;
    try {
      const first = await handle.stat();
      if (first.ino !== before.ino || first.dev !== before.dev || first.size !== before.size || !first.isFile()) throw new Error('PI 历史已变化，请重试');
      bytes = Buffer.alloc(first.size + 1);
      let offset = 0;
      while (offset < bytes.length) {
        const read = await handle.read(bytes, offset, bytes.length - offset, offset);
        if (!read.bytesRead) break;
        offset += read.bytesRead;
      }
      const after = await handle.stat();
      if (offset !== first.size || after.size !== first.size || after.mtimeMs !== first.mtimeMs || after.ctimeMs !== first.ctimeMs) throw new Error('PI 历史已变化，请重试');
      bytes = bytes.subarray(0, offset);
    } finally { await handle.close(); }
    await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
    await mkdir(target, { mode: 0o700 }); created = true;
    const snapshot = path.join(target, 'snapshot.jsonl');
    await writeFile(snapshot, bytes, { flag: 'wx', mode: 0o600 });
    const snapshotHandle = await open(snapshot, 'r');
    try { if (!await validatePiHistory(snapshotHandle, cwd)) throw new Error('PI 分支历史损坏'); }
    finally { await snapshotHandle.close(); }
    const manager = sdk.SessionManager.open?.(snapshot, target, cwd) as BranchManager | undefined;
    if (!manager?.getBranch || !manager.createBranchedSession) throw new Error('PI SDK不支持原生历史分支');
    const entryId = selectPiBranchLeaf(manager.getBranch(), requested);
    const file = manager.createBranchedSession(entryId);
    if (!file || path.dirname(file) !== target || file === snapshot) throw new Error('PI 分支生成失败');
    const info = await lstat(file);
    if (!info.isFile() || info.isSymbolicLink() || info.size > PI_BRANCH_MAX_BYTES) throw new Error('PI 分支历史过大，当前最多支持4MiB');
    // SDK的parentSession会指向临时快照；仅修正头部来源，不改写任何上下文entry。
    const output = await readFile(file);
    const newline = output.indexOf(10);
    if (newline < 0) throw new Error('PI 分支生成失败');
    const header = JSON.parse(output.subarray(0, newline).toString('utf8'));
    header.parentSession = source;
    const finalized = Buffer.concat([Buffer.from(JSON.stringify(header) + '\n'), output.subarray(newline + 1)]);
    if (finalized.length > PI_BRANCH_MAX_BYTES) throw new Error('PI 分支历史过大，当前最多支持4MiB');
    await writeFile(file, finalized);
    await chmod(file, 0o600);
    const resultHandle = await open(file, 'r');
    try { if (!await validatePiHistory(resultHandle, cwd)) throw new Error('PI 分支生成失败'); }
    finally { await resultHandle.close(); }
    await rm(snapshot);
    await commit?.(file);
    return { file, entryId };
  } catch (error) {
    if (created) await rm(target, { recursive: true, force: true });
    throw error;
  } finally { branching--; }
}
