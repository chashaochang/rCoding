import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AssistantSessionRuntime } from "./assistant-session-runtime.js";
import { AssistantSearchEvidenceStore, searchEvidence } from "./assistant-search-evidence.js";

const result = { content: [{ type: "text", text: "来源 https://source.test/news\n新闻正文" }] };
test("搜索错误、无来源和带凭据的链接不算可用证据", () => {
  for (const value of [{ ...result, isError: true }, { ...result, error: "fail" },
    { content: [{ type: "text", text: "没有结果" }] }, { content: [{ type: "text", text: "https://user:pass@test.invalid/a" }] }]) {
    assert.equal(searchEvidence("news", value, "topic"), undefined);
  }
  assert.deepEqual(searchEvidence("news", result, "topic")?.sources, ["https://source.test/news"]);
});

test("私有证据有界保存，跨Provider/分支/过期与符号链接不读取", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "assistant-evidence-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const files = new AssistantSessionRuntime(root), store = new AssistantSearchEvidenceStore(files);
  const entries = Array.from({ length: 12 }, (_, i) => ({ ...searchEvidence(String(i), result, "topic")!, excerpt: "中".repeat(6000) }));
  await store.save("one", "provider", entries);
  const file = path.join(files.workspacePath("one"), "search-evidence.json");
  assert.ok((await fs.stat(file)).size <= 128 * 1024);
  assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  const saved = await store.read("one", "provider");
  assert.ok(saved.length > 0 && saved.length <= 8); assert.equal(saved.at(-1)?.query, "11");
  assert.deepEqual(await store.read("one", "other"), []);
  await files.ensureWorkspace("branch");
  await fs.copyFile(file, path.join(files.workspacePath("branch"), "search-evidence.json"));
  assert.deepEqual(await store.read("branch", "provider"), []);
  await fs.symlink(files.workspacePath("one"), path.join(root, "alias"), "dir");
  assert.deepEqual(await store.read("alias", "provider"), []);
  await assert.rejects(store.save("alias", "provider", entries), /symlink/);
  await store.save("one", "provider", [{ ...entries[0]!, searchedAt: "2000-01-01T00:00:00Z" }]);
  assert.deepEqual(await store.read("one", "provider"), []);
  await fs.writeFile(file, "x".repeat(128 * 1024 + 1));
  assert.deepEqual(await store.read("one", "provider"), []);
});
