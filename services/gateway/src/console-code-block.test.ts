import test from "node:test";
import assert from "node:assert/strict";
import { languageDescriptorForFence } from "./console-assets/console-code-language.js";
import { highlightCodeTokens } from "../scripts/console-code-reader-entry.js";

test("围栏语言支持别名并对未知语言回退", () => {
  assert.deepEqual(languageDescriptorForFence("javascript"), { id: "javascript", label: "JavaScript" });
  assert.deepEqual(languageDescriptorForFence("ts"), { id: "typescript", label: "TypeScript" });
  assert.deepEqual(languageDescriptorForFence("unexpected"), { id: "plain-text", label: "代码" });
});

test("静态高亮保留原始代码，超限不解析", () => {
  const code = "const html = '<img src=x onerror=alert(1)>';\n";
  const tokens = highlightCodeTokens(code, "javascript");
  assert.equal(tokens?.map((token) => token.text).join(""), code);
  assert.ok(tokens?.some((token) => token.className.includes("tok-")));
  assert.equal(highlightCodeTokens("a".repeat(16_385), "javascript"), null);
});
