import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { downloadFileInChunks, SESSION_FILE_DOWNLOAD_CHUNK_BYTES } from "./console-assets/console-file-download.js";

function source(size: number) {
  const requests: Array<{ signal?: AbortSignal; headers: Record<string, string> }> = [];
  const request = async (_path: string, options: { signal?: AbortSignal; headers: Record<string, string> }) => {
    requests.push(options);
    const match = /^bytes=(\d+)-(\d+)$/.exec(options.headers.Range)!;
    const start = Number(match[1]);
    const end = Math.min(size - 1, Number(match[2]));
    if (!size) return new Response(null, { status: 416, headers: { "content-range": "bytes */0" } });
    let offset = start;
    return new Response(new ReadableStream({ pull(controller) {
      if (offset > end) return controller.close();
      const length = Math.min(64 * 1024, end - offset + 1);
      const chunk = Uint8Array.from({ length }, (_, i) => (offset + i) % 251);
      offset += length;
      controller.enqueue(chunk);
    } }), { status: 206, headers: {
      etag: '"version-1"', "content-range": `bytes ${start}-${end}/${size}`, "content-length": String(end - start + 1),
    } });
  };
  return { request, requests };
}

test("Console 32MiB分段流式保存完整，串行请求和缓冲保持有界", async () => {
  const size = 32 * 1024 * 1024 + 7;
  const fixture = source(size);
  const hash = createHash("sha256");
  const expected = createHash("sha256");
  let bytes = 0, closed = 0, largest = 0;
  const progress: Array<{ receivedBytes: number; totalBytes: number | null; percent: number | null }> = [];
  const result = await downloadFileInChunks(fixture.request, "/download", { writable: {
    async write(chunk: Uint8Array) { bytes += chunk.length; largest = Math.max(largest, chunk.length); hash.update(chunk); },
    async close() { closed++; }, async abort() { assert.fail("unexpected abort"); },
  }, onProgress: (value) => progress.push(value) });
  for (let offset = 0; offset < size; offset += 64 * 1024) {
    const length = Math.min(64 * 1024, size - offset);
    expected.update(Uint8Array.from({ length }, (_, i) => (offset + i) % 251));
  }
  assert.equal(result, null);
  assert.equal(bytes, size);
  assert.equal(closed, 1);
  assert.equal(largest, 64 * 1024);
  assert.equal(fixture.requests.length, 9);
  assert.equal(fixture.requests[0].headers.Range, `bytes=0-${SESSION_FILE_DOWNLOAD_CHUNK_BYTES - 1}`);
  assert.ok(fixture.requests.slice(1).every((r) => r.headers["If-Match"] === '"version-1"'));
  assert.equal(hash.digest("hex"), expected.digest("hex"));
  assert.ok(progress.length > 1);
  assert.ok(progress.every((item, index) => index === 0 || item.receivedBytes >= progress[index - 1].receivedBytes));
  assert.ok(progress.every((item) => item.totalBytes === size));
  assert.equal(progress.at(-1)?.receivedBytes, size);
  assert.equal(progress.at(-1)?.percent, 100);
});

test("Console兼容Blob保存及空文件", async () => {
  const fixture = source(20 * 1024 * 1024 + 1);
  const blob = await downloadFileInChunks(fixture.request, "/download");
  assert.equal(blob.size, 20 * 1024 * 1024 + 1);
  assert.equal(fixture.requests.length, 6);
  const empty = await downloadFileInChunks(source(0).request, "/download");
  assert.equal(empty.size, 0);
});

test("Console拒绝截断、错误范围及分段版本变化并中止保存", async () => {
  for (const headers of [
    { etag: '"v"', "content-range": "bytes 0-3/4" },
    { etag: '"v"', "content-range": "bytes 1-3/4" },
  ]) {
    let aborted = 0;
    await assert.rejects(() => downloadFileInChunks(async () => new Response(new Uint8Array([1]), { status: 206, headers }), "/download", {
      writable: { async write() {}, async close() { assert.fail(); }, async abort() { aborted++; } },
    }), /不完整|响应无效/);
    assert.equal(aborted, 1);
  }
  const fixture = source(SESSION_FILE_DOWNLOAD_CHUNK_BYTES + 1);
  await assert.rejects(() => downloadFileInChunks(async (p: string, o: never) => {
    const response = await fixture.request(p, o);
    if (fixture.requests.length > 1) response.headers.set("etag", '"changed"');
    return response;
  }, "/download"), /文件已变化/);
  assert.equal(fixture.requests.length, 2);
});

test("Console取消立即终止保存，不再请求下一段", async () => {
  const fixture = source(32 * 1024 * 1024);
  const controller = new AbortController();
  let aborted = 0;
  await assert.rejects(() => downloadFileInChunks(fixture.request, "/download", { signal: controller.signal, writable: {
    async write() { controller.abort(); }, async close() { assert.fail(); }, async abort() { aborted++; },
  } }), { name: "AbortError" });
  assert.equal(aborted, 1);
  assert.equal(fixture.requests.length, 1);
});
