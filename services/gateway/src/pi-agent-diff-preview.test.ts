import test from "node:test";
import assert from "node:assert/strict";
import { piDiffPreview } from "./pi-agent-diff-preview.js";
import { renderToolDiff } from "./console-assets/console-tool-diff.js";

test("Pi 补丁预览按字符/行截断，SDK 显示文本不冒充标准补丁", () => {
  assert.deepEqual(piDiffPreview({ patch: "@@ -1 +1 @@\n-a\n+b" }), {
    diff: "@@ -1 +1 @@\n-a\n+b", diffFormat: "unified", diffTruncated: false,
  });
  assert.equal(piDiffPreview({ diff: "+1 b" }).diffFormat, "text");
  assert.equal(piDiffPreview({ patch: "x".repeat(100_000) }).diff.length, 32768);
  const many = piDiffPreview({ patch: "+a\n".repeat(100_000) });
  assert.equal(many.diff.split("\n").length, 400);
  assert.equal(many.diffTruncated, true);
  assert.equal(piDiffPreview({ patch: "x".repeat(32767) + "😀" }).diff.length, 32767);
});

// 最小 DOM 替身：检查使用 textContent 而非 HTML、真实行号和增删标识。
class Element {
  className = ""; textContent = ""; children: Element[] = [];
  append(...children: Element[]) { this.children.push(...children); }
  replaceChildren(...children: Element[]) { this.children = children; }
}
test("Console 单操作差异渲染行号与增删，HTML 只作为文本", () => {
  const parent = new Element();
  renderToolDiff(parent, "--- a/x\n+++ b/x\n@@ -7 +9 @@\n-old\n+<img onerror=alert(1)>", { createElement: () => new Element() });
  const rows = parent.children[0].children;
  assert.deepEqual(rows.find(row => row.className === "removed")?.children.map(c => c.textContent), ["7", "", "−", "old"]);
  assert.deepEqual(rows.find(row => row.className === "added")?.children.map(c => c.textContent), ["", "9", "+", "<img onerror=alert(1)>"]);
});
