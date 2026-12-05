import { piImageHeader } from './pi-agent-image-header.js';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import type { SessionAttachment } from './session.js';
import type { WorkspaceFileReference } from './workspace-file.js';
import { appendAttachmentPrompt, attachmentPathsEqual } from './attachment.js';

export interface PiImageContent { type: 'image'; data: string; mimeType: string }
export interface PiInputContext {
  sessionId: string; workspacePath: string; prompt: string;
  attachments?: SessionAttachment[]; workspaceFileRefs?: WorkspaceFileReference[];
  normalizeImage?: (bytes: Buffer, mimeType: string) => Promise<{ data: string; mimeType: string; originalWidth?: number; originalHeight?: number; width?: number; height?: number; wasResized?: boolean } | null>;
  model?: unknown; signal?: AbortSignal; maxPromptChars?: number;
}
export class PiInputError extends Error {}
export const PI_INPUT_IMAGE_BYTES = 2 * 1024 * 1024;
let preparing = 0;
const fail = (message: string): never => { throw new PiInputError(message); };

/** 只在可信根内解析相对路径；拒绝父级链接，读取句柄再核对身份，不宣称OS沙箱。 */
async function checkedPath(root: string, relative: string): Promise<string> {
  if (!relative || relative.length > 4096 || /[\0\r\n]/.test(relative) || path.isAbsolute(relative)
    || /^[A-Za-z]:/.test(relative)) return fail('输入文件路径无效');
  const segments = relative.replaceAll('\\', '/').split('/');
  if (segments.some(s => s === '..' || s === '.' || !s)) return fail('输入文件路径无效');
  let target = root;
  for (const [i, segment] of segments.entries()) {
    target = path.join(target, segment);
    const stat = await lstat(target);
    if (stat.isSymbolicLink() || (i < segments.length - 1 ? !stat.isDirectory() : !stat.isFile())) {
      return fail('输入文件路径必须为普通文件，不能包含符号链接');
    }
  }
  if (await realpath(target) !== target) return fail('输入文件路径已变化');
  return target;
}

async function readBounded(file: string, limit: number, signal?: AbortSignal): Promise<Buffer> {
  signal?.throwIfAborted();
  const before = await lstat(file);
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const first = await handle.stat();
    if (!first.isFile() || first.ino !== before.ino || first.dev !== before.dev || first.size > limit) {
      return fail('输入文件过大或已变化');
    }
    const buffer = Buffer.alloc(first.size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      signal?.throwIfAborted();
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    const after = await handle.stat();
    if (offset !== first.size || after.size !== first.size || after.mtimeMs !== first.mtimeMs || after.ctimeMs !== first.ctimeMs) {
      return fail('输入文件已变化，请重新选择');
    }
    signal?.throwIfAborted();
    return buffer.subarray(0, offset);
  } finally { await handle.close(); }
}

function imageMime(bytes: Buffer): string {
  const header = piImageHeader(bytes);
  if (!header) return fail('图片格式无效，仅支持 PNG、JPEG、WebP 和 GIF');
  if (!header.width || !header.height || header.width * header.height > 16_000_000) return fail('图片尺寸过大或无效');
  return header.mimeType;
}

export function piImageIdentity(images: PiImageContent[]): { fingerprint: string; bytes: number } {
  const hash = createHash('sha256');
  let bytes = 0;
  for (const image of images) { hash.update(image.mimeType + '\0' + image.data + '\0'); bytes += image.data.length; }
  return { fingerprint: images.length ? hash.digest('hex') : '', bytes };
}

export async function preparePiInputContext(input: PiInputContext): Promise<{ prompt: string; images: PiImageContent[] }> {
  input.signal?.throwIfAborted();
  const attachments = input.attachments ?? [];
  const refs = input.workspaceFileRefs ?? [];
  if (input.prompt.length > (input.maxPromptChars ?? 1_048_576)) return fail('输入上下文过长，请减少引用内容');
  if (attachments.some(a => [a.originalName, a.mimeType, a.relativePath, a.absolutePath,
    a.extractedTextRelativePath ?? '', a.extractedTextAbsolutePath ?? ''].some(v => typeof v !== 'string' || v.length > 4096))
    || refs.some(r => typeof r.path !== 'string' || r.path.length > 4096)) return fail('输入文件路径无效');
  if (attachments.length > 5 || refs.length > 5) return fail('每轮最多选择5个附件和5个引用');
  if (preparing >= 4) return fail('输入文件正在处理中，请稍后重试');
  preparing++;
  try {
    let prompt = input.prompt;
    const images: PiImageContent[] = [];
    const root = attachments.length || refs.length ? await realpath(input.workspacePath) : '';
    let imageBytes = 0;
    for (const attachment of attachments) {
      input.signal?.throwIfAborted();
      if (!/^[A-Za-z0-9_-]{1,128}$/.test(input.sessionId)
        || ![".rcoding", ".rcodex"].some((directory) =>
          attachment.relativePath.startsWith(`${directory}/attachments/${input.sessionId}/`))
        || !attachmentPathsEqual(path.resolve(input.workspacePath, attachment.relativePath), attachment.absolutePath)) {
        return fail('附件不属于当前会话');
      }
      const file = await checkedPath(root, attachment.relativePath);
      const stat = await lstat(file);
      if (stat.size !== attachment.size) return fail('附件大小已变化，请重新上传');
      if (attachment.extractedTextRelativePath || attachment.extractedTextAbsolutePath) {
        if (!attachment.extractedTextRelativePath || !attachment.extractedTextAbsolutePath
          || ![".rcoding", ".rcodex"].some((directory) =>
            attachment.extractedTextRelativePath!.startsWith(`${directory}/attachments/${input.sessionId}/`))
          || !attachmentPathsEqual(path.resolve(input.workspacePath, attachment.extractedTextRelativePath), attachment.extractedTextAbsolutePath)) {
          return fail('附件抽取文本路径无效');
        }
        await checkedPath(root, attachment.extractedTextRelativePath);
      }
      if (attachment.kind !== 'image') continue;
      const model = input.model as { input?: string[] } | undefined;
      if (!model?.input?.includes('image')) return fail('当前模型不支持图片，请选择支持图片的模型');
      imageBytes += stat.size;
      if (imageBytes > PI_INPUT_IMAGE_BYTES) return fail('本轮图片总量过大，请压缩到2MiB以内');
      const bytes = await readBounded(file, stat.size, input.signal);
      const mimeType = imageMime(bytes);
      // Runtime 使用SDK公开resize接口预检；坏图明确失败，避免prompt静默省略图像。
      const normalized = input.normalizeImage ? await input.normalizeImage(bytes, mimeType)
        : { data: bytes.toString('base64'), mimeType };
      if (!normalized) return fail('图片无法解码，请重新上传有效图片');
      input.signal?.throwIfAborted();
      images.push({ type: 'image', data: normalized.data, mimeType: normalized.mimeType });
      if (normalized.wasResized) prompt += `\n[图片 ${attachment.originalName}：原始 ${normalized.originalWidth}x${normalized.originalHeight}，发送 ${normalized.width}x${normalized.height}]`;
      if (piImageIdentity(images).bytes > Math.ceil(PI_INPUT_IMAGE_BYTES / 3) * 4) return fail('本轮图片编码后过大，请减少图片');
    }
    prompt = appendAttachmentPrompt(prompt, attachments);
    let textBytes = 0;
    for (const ref of refs) {
      const file = await checkedPath(root, ref.path);
      const bytes = await readBounded(file, Math.min(1_048_576, 2 * 1_048_576 - textBytes), input.signal);
      textBytes += bytes.length;
      let text: string;
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
      catch { return fail('引用文件不是有效UTF-8文本'); }
      if (text.includes('\0')) return fail('引用文件不是普通文本');
      prompt += `\n\n--- 文件：${ref.path} ---\n${text}\n--- 结束：${ref.path} ---`;
    }
    if (prompt.length > (input.maxPromptChars ?? 1_048_576)) return fail('输入上下文过长，请减少引用内容');
    if (Buffer.byteLength(JSON.stringify({ prompt, images })) > 3.5 * 1024 * 1024) return fail('输入上下文过长，请减少引用内容');
    input.signal?.throwIfAborted();
    return { prompt, images };
  } catch (error) {
    if (error instanceof PiInputError || input.signal?.aborted) throw error;
    return fail('输入文件不可读取，请重新选择或上传');
  } finally { preparing--; }
}
