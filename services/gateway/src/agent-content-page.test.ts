import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { readDirectContentPage } from "./agent-content-page.js";

test("大正文分页只读取页范围且 UTF-8 不产生乱码", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-content-page-"));
  try {
    const file = path.join(root, "content.bin");
    const text = "中文🙂".repeat(100000);
    await fs.writeFile(file, text);
    const page = await readDirectContentPage(file, 10001, 256 * 1024, 16 * 1024 * 1024);
    assert.ok(page);
    assert.ok(page.bytesRead <= 256 * 1024 + 7);
    assert.doesNotMatch(page.buffer.toString("utf8"), /�/);
    assert.deepEqual(page.buffer, Buffer.from(text).subarray(page.start, page.end));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
