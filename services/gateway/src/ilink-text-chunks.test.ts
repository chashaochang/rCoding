import assert from "node:assert/strict";
import test from "node:test";
import { splitIlinkText, MAX_ILINK_CONTENT_BYTES, ILINK_TEXT_CHUNK_BYTES } from "./ilink-text-chunks.js";

test("短消息原样保留，长消息按段落与 UTF-8 上限分段", () => {
  assert.deepEqual(splitIlinkText("  短消息\n"), ["  短消息\n"]);
  const text = ("新闻 👨‍👩‍👧‍👦 e\u0301\n".repeat(150) + "\n").repeat(3);
  const chunks = splitIlinkText(text);
  assert.ok(chunks.length > 1);
  assert.equal(chunks.map((s) => s.replace(/^\[\d+\/\d+\]\n/, "")).join(""), text);
  for (const chunk of chunks) {
    assert.ok(Buffer.byteLength(chunk) <= ILINK_TEXT_CHUNK_BYTES);
    assert.equal(Buffer.from(chunk).toString(), chunk);
    assert.doesNotMatch(chunk, /\uFFFD/);
  }
  assert.ok(chunks[0]?.endsWith("\n"));
});

test("没有换行的汉字、emoji 和长空白不会漏字或截断", () => {
  for (const text of ["汉".repeat(5000), "🙂".repeat(4000), "x" + " ".repeat(10000) + "z", "a".repeat(4000)]) {
    const chunks = splitIlinkText(text);
    assert.equal(chunks.map((s) => s.replace(/^\[\d+\/\d+\]\n/, "")).join(""), text);
    assert.ok(chunks.every((s) => Buffer.byteLength(s) <= ILINK_TEXT_CHUNK_BYTES));
  }
});

test("超长内容明确拒绝，正好到边界仍完整", () => {
  const text = "a".repeat(MAX_ILINK_CONTENT_BYTES);
  assert.equal(splitIlinkText(text).map((s) => s.replace(/^\[\d+\/\d+\]\n/, "")).join(""), text);
  assert.throws(() => splitIlinkText(text + "a"), /ilink_message_too_long/);
});
