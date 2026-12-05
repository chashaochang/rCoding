import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import { readAttachmentMultipart } from "./attachment-upload.js";
import { MAX_INLINE_ATTACHMENT_BYTES } from "./attachment.js";
import type { RemoteSession } from "./session.js";

async function fixture(t: test.TestContext) {
  const root = await mkdtemp(path.join(tmpdir(), "rcoding-multipart-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = path.join(root, ".rcoding/attachments/test");
  await mkdir(directory, { recursive: true });
  const req = Object.assign(new PassThrough(), { headers: { "content-type": "multipart/form-data; boundary=upload" } });
  const result = readAttachmentMultipart(req as never, { id: "test", workspacePath: root } as RemoteSession, directory);
  return { req, result, directory };
}
const header = (name: string) => `--upload\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`;

test("multipart 接受超过旧上限的大二进制，原始字节一致", async (t) => {
  const { req, result } = await fixture(t);
  const content = Buffer.alloc(MAX_INLINE_ATTACHMENT_BYTES + 1024, 0xff);
  req.end(Buffer.concat([Buffer.from(header("固件.bin")), content, Buffer.from("\r\n--upload--\r\n")]));
  const [attachment] = await result;
  assert.equal(attachment?.size, content.length);
  assert.equal(attachment?.originalName, "固件.bin");
  assert.deepEqual(await readFile(attachment!.absolutePath), content);
});

test("分段大图片上传不误拒绝，返回文件引用避免内联解码", async (t) => {
  const { req, result } = await fixture(t);
  req.write(header("large.png"));
  req.write(Buffer.alloc(MAX_INLINE_ATTACHMENT_BYTES + 1));
  await new Promise((resolve) => setImmediate(resolve));
  req.end("\r\n--upload--\r\n");
  const [attachment] = await result;
  assert.equal(attachment?.kind, "file");
  assert.equal(attachment?.size, MAX_INLINE_ATTACHMENT_BYTES + 1);
});

test("超量和中途断开的 multipart 等写流关闭再清理所有文件", async (t) => {
  for (const mode of ["count", "aborted"]) {
    const { req, result, directory } = await fixture(t);
    const rejected = assert.rejects(result, mode === "count" ? /too_many_attachments/ : /attachment_upload_aborted/);
    if (mode === "count") {
      req.end(Array.from({ length: 6 }, (_, i) => header(`${i}.exe`) + "content\r\n").join("") + "--upload--\r\n");
    } else {
      req.write(header("partial.exe") + "content");
      req.emit("aborted");
    }
    await rejected;
    assert.deepEqual(await readdir(directory), []);
    req.destroy();
  }
});
