import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { forwardLoopbackHttp } from "./relay-client.js";
import { sessionFileETag, type SessionDownloadFile } from "./session-file-access.js";
import { parseSessionDownloadRange, streamSessionFileDownload } from "./session-file-download.js";

async function fixture(run: (input: { url: string; port: number; file: SessionDownloadFile; errors: Error[]; waitForDownloads: () => Promise<void> }) => Promise<void>) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-download-"));
  const absolutePath = path.join(directory, "你好 archive.bin");
  await fs.writeFile(absolutePath, Buffer.from("0123456789"));
  const stats = await fs.stat(absolutePath);
  const file = { absolutePath, relativePath: "archive.bin", displayName: "你好 archive.bin", size: stats.size, modifiedAt: stats.mtime.toISOString(), etag: sessionFileETag(stats) };
  const errors: Error[] = [];
  const pending = new Set<Promise<void>>();
  const server = http.createServer((req, res) => {
    const operation = streamSessionFileDownload(req, res, file)
      .catch((error) => { errors.push(error); res.destroy(); })
      .finally(() => { pending.delete(operation); });
    pending.add(operation);
  });
  const waitForDownloads = async () => { await Promise.all([...pending]); };
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  try {
    await run({ url: `http://127.0.0.1:${address.port}/download`, port: address.port, file, errors, waitForDownloads });
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await waitForDownloads();
    await fs.rm(directory, { recursive: true, force: true });
  }
}

test("Range 支持首尾、开放结束和后缀，拒绝多范围及越界", () => {
  assert.equal(parseSessionDownloadRange(undefined, 10), undefined);
  assert.deepEqual(parseSessionDownloadRange("bytes=2-4", 10), { start: 2, end: 4 });
  assert.deepEqual(parseSessionDownloadRange("bytes=8-99", 10), { start: 8, end: 9 });
  assert.deepEqual(parseSessionDownloadRange("bytes=8-", 10), { start: 8, end: 9 });
  assert.deepEqual(parseSessionDownloadRange("bytes=-3", 10), { start: 7, end: 9 });
  for (const range of ["bytes=10-", "bytes=4-2", "bytes=-0", "bytes=-", "bytes=0-1,3-4", "bytes=9007199254740992-"]) {
    assert.equal(parseSessionDownloadRange(range, 10), null);
  }
  assert.equal(parseSessionDownloadRange("bytes=0-1", 0), null);
});

test("直接下载和分段下载保持长度、中文名和版本", async () => fixture(async ({ url, file }) => {
  const whole = await fetch(url);
  assert.equal(whole.status, 200);
  assert.equal(whole.headers.get("accept-ranges"), "bytes");
  assert.equal(whole.headers.get("content-length"), "10");
  assert.match(whole.headers.get("content-disposition")!, /filename\*=UTF-8''%E4%BD%A0/);
  assert.equal(await whole.text(), "0123456789");
  const response = await fetch(url, { headers: { Range: "bytes=3-6", "If-Match": file.etag } });
  assert.equal(response.status, 206);
  assert.equal(response.headers.get("content-range"), "bytes 3-6/10");
  assert.equal(response.headers.get("content-length"), "4");
  assert.equal(response.headers.get("etag"), file.etag);
  assert.equal(await response.text(), "3456");
}));

test("非法范围返回 416，版本变化返回 412，不退化为全量下载", async () => fixture(async ({ url, file }) => {
  const invalid = await fetch(url, { headers: { Range: "bytes=10-20" } });
  assert.equal(invalid.status, 416);
  assert.equal(invalid.headers.get("content-range"), "bytes */10");
  const stale = await fetch(url, { headers: { Range: "bytes=0-3", "If-Match": '"stale"' } });
  assert.equal(stale.status, 412);
  assert.equal((await stale.json() as { error: string }).error, "session_file_changed");
  await fs.writeFile(file.absolutePath, "changed");
  const changed = await fetch(url, { headers: { Range: "bytes=0-3", "If-Match": file.etag } });
  assert.equal(changed.status, 412);
}));

test("空文件与 HEAD 无响应体，If-Range 不匹配按标准返回整份文件", async () => fixture(async ({ url, file }) => {
  const head = await fetch(url, { method: "HEAD", headers: { Range: "bytes=0-3" } });
  assert.equal(head.status, 206);
  assert.equal(await head.text(), "");
  const oldRange = await fetch(url, { headers: { Range: "bytes=0-3", "If-Range": '"old"' } });
  assert.equal(oldRange.status, 200);
  assert.equal(await oldRange.text(), "0123456789");
  await fs.truncate(file.absolutePath, 0);
  const stats = await fs.stat(file.absolutePath);
  file.etag = sessionFileETag(stats);
  const empty = await fetch(url);
  assert.equal(empty.status, 200);
  assert.equal(empty.headers.get("content-length"), "0");
  assert.equal(await empty.text(), "");
}));

test("32MiB 文件经现有 Relay 顺序分段下载完整且每段不超过 4MiB", async () => fixture(async ({ port, file }) => {
  const block = Buffer.alloc(1024 * 1024);
  for (let i = 0; i < block.length; i++) block[i] = i % 251;
  const sourceHash = createHash("sha256");
  const handle = await fs.open(file.absolutePath, "w");
  try {
    for (let i = 0; i < 32; i++) { await handle.write(block); sourceHash.update(block); }
  } finally { await handle.close(); }
  const stats = await fs.stat(file.absolutePath);
  file.etag = sessionFileETag(stats);
  const receivedHash = createHash("sha256");
  let bytes = 0;
  for (let start = 0; start < stats.size; start += 4 * 1024 * 1024) {
    const end = Math.min(stats.size - 1, start + 4 * 1024 * 1024 - 1);
    const result = await forwardLoopbackHttp({ port, frame: {
      version: 1, type: "http-request", requestId: `segment-${start}`,
      payload: { method: "GET", path: "/download", headers: { range: `bytes=${start}-${end}`, "if-match": file.etag }, bodyBase64: "" },
    } });
    assert.equal(result.statusCode, 206);
    assert.equal(result.headers["content-range"], `bytes ${start}-${end}/${stats.size}`);
    assert.equal(result.headers.etag, file.etag);
    assert.equal(result.body.length, end - start + 1);
    receivedHash.update(result.body);
    bytes += result.body.length;
  }
  assert.equal(bytes, 32 * 1024 * 1024);
  assert.equal(receivedHash.digest("hex"), sourceHash.digest("hex"));
}));

test("下载取消会终止文件流，服务器仍可处理后续下载", async () => fixture(async ({ url, file, errors, waitForDownloads }) => {
  await fs.truncate(file.absolutePath, 64 * 1024 * 1024);
  file.etag = sessionFileETag(await fs.stat(file.absolutePath));
  const controller = new AbortController();
  const response = await fetch(url, { signal: controller.signal });
  const reader = response.body!.getReader();
  await reader.read();
  controller.abort();
  await reader.cancel().catch(() => {});
  await waitForDownloads();
  assert.equal(errors.length, 1);
  const next = await fetch(url, { headers: { Range: "bytes=0-9" } });
  assert.equal(next.status, 206);
  assert.equal((await next.arrayBuffer()).byteLength, 10);
}));

test("传输途中截断文件会中止响应，不能产生伪成功文件", async () => fixture(async ({ url, file, errors, waitForDownloads }) => {
  await fs.truncate(file.absolutePath, 64 * 1024 * 1024);
  file.etag = sessionFileETag(await fs.stat(file.absolutePath));
  const response = await fetch(url);
  const reader = response.body!.getReader();
  await reader.read();
  await fs.truncate(file.absolutePath, 0);
  await assert.rejects(async () => {
    while (!(await reader.read()).done) { /* 读取到服务器主动中止连接。 */ }
  });
  // 客户端先感知断开，服务端要等文件句柄关闭后才记录异常；等待完成信号而非延时猜测。
  await waitForDownloads();
  assert.equal(errors.length, 1);
  assert.equal(errors[0]!.message, "session_file_changed");
}));
