import type http from "node:http";
import { createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import type { Readable, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import Busboy from "busboy";
import {
  assertAttachmentUploadAllowed, assertSessionAttachmentKindAllowed,
  createAttachmentFileName, ensurePathInside, MAX_INLINE_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS_PER_TURN, withExtractedOfficeText,
} from "./attachment.js";
import { sessionTypeOf, type RemoteSession, type SessionAttachment } from "./session.js";

/** 调用方负责认证、工作区边界和目录准备；此处只流式保存本次 multipart。 */
export function readAttachmentMultipart(
  req: http.IncomingMessage,
  session: RemoteSession,
  directory: string,
): Promise<SessionAttachment[]> {
  return new Promise((resolve, reject) => {
    const attachments: SessionAttachment[] = [];
    const createdPaths: string[] = [];
    const writes: Promise<void>[] = [];
    const streams: Array<Readable | Writable> = [];
    let failed = false;
    const parser = Busboy({
      headers: req.headers,
      // 手机和浏览器均使用 UTF-8 文件名，不能按 Busboy 默认 latin1 解码。
      defParamCharset: "utf8",
      limits: { files: MAX_ATTACHMENTS_PER_TURN },
    });
    const detach = () => {
      req.off("aborted", aborted);
      req.off("error", fail);
      req.off("timeout", timedOut);
      req.setTimeout?.(0);
    };
    const fail = (error: Error) => {
      if (failed) return;
      failed = true;
      // 等当前 Busboy 事件栈结束后关闭流，避免在 limit 回调里破坏解析器状态。
      // 必须等写流关闭再删除，防止文件尚未 open 就清理，留下迟到的残片。
      queueMicrotask(() => {
        req.unpipe(parser);
        for (const stream of streams) stream.destroy(error);
        parser.destroy();
        req.resume();
        void Promise.allSettled(writes).then(async () => {
          await Promise.allSettled(createdPaths.map((file) => fs.rm(file, { force: true })));
          detach();
          reject(error);
        });
      });
    };
    const aborted = () => fail(new Error("attachment_upload_aborted"));
    const timedOut = () => {
      fail(new Error("attachment_upload_timeout"));
      req.destroy();
    };
    // 限制的是无数据停滞时间，持续传输的大文件没有大小/总时长上限。
    req.setTimeout?.(120_000);
    req.once("timeout", timedOut);
    req.once("aborted", aborted);
    req.once("error", fail);
    parser.on("file", (_field, file, info) => {
      file.on("error", fail);
      if (failed) { file.resume(); return; }
      const originalName = info.filename || "attachment";
      const mimeType = info.mimeType || "application/octet-stream";
      try {
        const kind = assertAttachmentUploadAllowed({ originalName, mimeType, size: 0 });
        assertSessionAttachmentKindAllowed(sessionTypeOf(session), kind);
        const { id, safeName, storedName } = createAttachmentFileName(originalName);
        const absolutePath = path.resolve(directory, storedName);
        ensurePathInside(directory, absolutePath);
        let size = 0;
        const output = createWriteStream(absolutePath, { flags: "wx" });
        createdPaths.push(absolutePath);
        streams.push(file, output);
        file.on("data", (chunk: Buffer) => { size += chunk.length; });
        const write = pipeline(file, output).then(() => {
          if (failed) return;
          assertAttachmentUploadAllowed({ originalName, mimeType, size });
          // 大图片完整保存为文件引用，避免后续运行时将整张图片转成巨大的 Base64。
          const storedKind = sessionTypeOf(session) !== "assistant" && size > MAX_INLINE_ATTACHMENT_BYTES
            ? "file" : kind;
          attachments.push({ id, originalName: safeName, mimeType, size, kind: storedKind,
            absolutePath, relativePath: path.posix.join(".rcoding", "attachments", session.id, storedName) });
        }).catch(fail);
        // 创建时即挂错误处理，不能等整个请求 finish 才处理超限/断流异常。
        writes.push(write);
      } catch (error) {
        file.resume();
        fail(error instanceof Error ? error : new Error("attachment_upload_failed"));
      }
    });
    parser.on("filesLimit", () => fail(new Error("too_many_attachments")));
    parser.on("error", fail);
    parser.on("finish", () => {
      void Promise.all(writes).then(async () => {
        if (failed) return;
        const result = sessionTypeOf(session) === "assistant" ? attachments
          : await Promise.all(attachments.map(withExtractedOfficeText));
        detach();
        resolve(result);
      }).catch(fail);
    });
    req.pipe(parser);
  });
}
