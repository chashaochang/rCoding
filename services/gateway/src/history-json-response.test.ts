import test from "node:test";
import assert from "node:assert/strict";
import { gunzipSync } from "node:zlib";
import type { IncomingMessage, ServerResponse } from "node:http";
import { acceptsGzip, writeCompressedHistoryJson } from "./history-json-response.js";

test("gzip 协商遵守显式禁用和通配符优先级", () => {
  for (const value of [undefined, "br", "gzip;q=0", "*;q=1, gzip;q=0", "gzip;q=no"]) assert.equal(acceptsGzip(value), false);
  for (const value of ["gzip", "br, gzip;q=0.5", "*", "GZIP; q=1"]) assert.equal(acceptsGzip(value), true);
});

test("历史压缩往返一致，小响应和禁用协商保持原文", async () => {
  for (const [encoding, text, expected] of [["gzip", "中文历史".repeat(5000), true], ["gzip", "短", false], ["gzip;q=0", "x".repeat(10000), false]] as const) {
    let headers: Record<string, unknown> = {}, body = Buffer.alloc(0);
    const req = { headers: { "accept-encoding": encoding } } as IncomingMessage;
    const res = { writeHead: (status: number, value: Record<string, unknown>) => { assert.equal(status, 200); headers = value; }, end: (value: Buffer) => { body = value; } } as unknown as ServerResponse;
    await writeCompressedHistoryJson(req, res, { text });
    assert.equal(headers["Content-Encoding"] === "gzip", expected);
    assert.equal(headers["Content-Length"], body.length);
    assert.equal(headers.Vary, "Accept-Encoding");
    assert.deepEqual(JSON.parse((expected ? gunzipSync(body) : body).toString()), { text });
  }
});

test("已断开的响应不写入，超过压缩大小上限仍完整返回", async () => {
  await writeCompressedHistoryJson({ headers: {} } as IncomingMessage, { destroyed: true } as ServerResponse, {});
  let compressed = false, bytes = 0;
  const payload = { text: "x".repeat(8 * 1024 * 1024 + 1) };
  await writeCompressedHistoryJson({ headers: { "accept-encoding": "gzip" } } as IncomingMessage, {
    writeHead: (_: number, headers: Record<string, unknown>) => { compressed = !!headers["Content-Encoding"]; },
    end: (body: Buffer) => { bytes = body.length; },
  } as unknown as ServerResponse, payload);
  assert.equal(compressed, false);
  assert.equal(bytes, Buffer.byteLength(JSON.stringify(payload)));
});
