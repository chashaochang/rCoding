import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  MAX_GENERATED_IMAGE_BYTES,
  parseGeneratedImageBase64,
  persistGeneratedImageResult,
} from "./generated-image-result.js";

const png = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d,
]);

test("parseGeneratedImageBase64 会识别 PNG 并计算完整性信息", () => {
  const result = parseGeneratedImageBase64(png.toString("base64"));

  assert.deepEqual(
    result && {
      mimeType: result.mimeType,
      extension: result.extension,
      byteSize: result.byteSize,
      sha256: result.sha256,
    },
    {
      mimeType: "image/png",
      extension: ".png",
      byteSize: png.length,
      sha256: createHash("sha256").update(png).digest("hex"),
    },
  );
});

test("parseGeneratedImageBase64 兼容 JPEG、GIF 和 WebP 文件头", () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  const gif = Buffer.from("GIF89a", "ascii");
  const webp = Buffer.concat([
    Buffer.from("RIFF", "ascii"),
    Buffer.alloc(4),
    Buffer.from("WEBP", "ascii"),
  ]);

  assert.equal(parseGeneratedImageBase64(jpeg.toString("base64"))?.mimeType, "image/jpeg");
  assert.equal(parseGeneratedImageBase64(gif.toString("base64"))?.mimeType, "image/gif");
  assert.equal(parseGeneratedImageBase64(webp.toString("base64"))?.mimeType, "image/webp");
});

test("parseGeneratedImageBase64 会拒绝非法、非图片和超限数据", () => {
  assert.equal(parseGeneratedImageBase64("not base64"), undefined);
  assert.equal(parseGeneratedImageBase64(Buffer.from("plain text").toString("base64")), undefined);

  const oversized = Buffer.alloc(MAX_GENERATED_IMAGE_BYTES + 1);
  png.copy(oversized, 0);
  assert.equal(parseGeneratedImageBase64(oversized.toString("base64")), undefined);
});

test("persistGeneratedImageResult 使用内容哈希写入会话工作区", async () => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-image-result-"));
  const result = parseGeneratedImageBase64(png.toString("base64"));
  assert.ok(result);

  const persisted = persistGeneratedImageResult({
    workspacePath,
    sessionId: "session-1",
    result,
  });

  assert.equal(
    persisted.relativePath,
    `.rcoding/generated-images/session-1/${result.sha256}.png`,
  );
  assert.deepEqual(await fs.readFile(persisted.absolutePath), png);

  const directoryEntries = await fs.readdir(path.dirname(persisted.absolutePath));
  assert.deepEqual(directoryEntries, [`${result.sha256}.png`]);
});
